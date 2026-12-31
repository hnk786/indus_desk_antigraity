import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { BRAND } from './shared/brand.ts';
import { GoogleGenAI, Type } from '@google/genai';

// Guard against transient WebSocket readyState errors inside third-party broker SDKs (e.g. fyers-api-v3)
process.on('uncaughtException', (err) => {
  const msg = err?.message ?? '';
  if (msg.includes('WebSocket is not open') || msg.includes('readyState 0')) {
    console.warn('[Server] Suppressed transient broker WebSocket error:', msg);
    return;
  }
  console.error('[Server] Uncaught exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason ?? '');
  if (msg.includes('WebSocket is not open') || msg.includes('readyState 0')) {
    console.warn('[Server] Suppressed transient broker WebSocket rejection:', msg);
    return;
  }
  console.error('[Server] Unhandled rejection:', reason);
});
import { fyersWebSocketManager } from './server/services/fyersWebSocketService.ts';
import {
  appendAlgoAudit,
  evaluatePreTradeRiskGate,
  getAlgoAuditLog,
  getAlgoRiskConfig,
  getRuntimeBrokerSession,
  setKillSwitch,
  setRuntimeBrokerSession,
  updateAlgoRiskConfig,
} from './server/services/algoRiskGuard.ts';
import {
  applyManagedTradeAction,
  computeRiskBasedQty,
  computeStructuralInitialSl,
  createManagedTrade,
  listManagedTrades,
  syncManagedTradesWithMarket,
} from './server/services/tradeManagementService.ts';
import {
  getHandsFreePaperAlgoStatus,
  runHandsFreePaperAlgoTick,
  startHandsFreePaperAlgoDaemon,
} from './server/services/handsFreePaperAlgoDaemon.ts';
import {
  refreshOpenOptionTradePrices,
  resolveAltronAtmOptionTrade,
  resolveManagedTradePrice,
} from './server/services/altronOptionExecutor.ts';
import { fetchOrbOptionTelemetryBatch } from './server/services/altronOptionTelemetryService.ts';
import { getAltronOptionStatsDb } from './server/db/altronOptionStatsDb.ts';
import { resolveActiveStockExpiryCycle } from './server/services/expiryCycleResolver.ts';
import {
  getBackfillStatusSnapshot,
  recordLiveTelemetryToDb,
  startExpiryHistoricalBackfill,
} from './server/services/altronOptionHistoryService.ts';
import {
  computePaperTradeAnalytics,
  paperTradesToCsv,
} from './server/engines/paperTradeAnalyticsEngine.ts';
import {
  getIstClockNow,
  getTradeWindowBlockReason,
  isTradeInitiationAllowedIst,
} from './server/services/nseMarketClock.ts';
import {
  computeAttributionThrottleRules,
  computeTradeAttributionReport,
  evaluateEventGuardAndPead,
  evaluateMarketRegimeGovernor,
  evaluateOptionChainOiWall,
  evaluateSmartMoneyAccumulation,
  matchTradeThrottleRules,
  type OiWallAssessment,
  type SmartMoneyAccumulationSnapshot,
} from './server/engines/algoIntelligenceEngine.ts';
import {
  fetchBrokerOrderBook,
  panicSquareOffBrokerPositions,
  routeAlgoOrder,
} from './server/services/brokerOrderRouter.ts';
import {
  enrichPeersBatch,
  getExtendedAllNseStocks,
  getLiveApiMetrics,
  getLiveMarketDataset,
  getOrEnrichLiveStockDetail,
  getSectoralIndicesIntradaySnapshot,
  setCachedMemoryDataset,
  syncDwmRsiQuotes,
  syncIntradayMomentumQuotes,
  updateCachedFiiDiiAndDeals,
} from './server/services/liveMarketService.ts';
import { fetchLiveFiiDiiAndDeals } from './server/services/fiiDiiService.ts';
import {
  buildEarningsBoardSnapshot,
  formatEarningsTelegramDigest,
} from './server/services/earningsBoardService.ts';
import { buildMacroPolicyCalendarEvents } from './server/services/macroCalendarData.ts';
import {
  buildLiveCatalystSuggestions,
  deleteQueuePack,
  generateMultiPlatformPack,
  loadPublisherConfig,
  loadSocialQueue,
  maskPublisherConfig,
  postSignedWebhook,
  publishSocialPack,
  savePublisherConfig,
  synthesizeAndRenderPackReel,
  upsertQueuePack,
  type SocialAutopilotPack,
} from './server/services/socialPublisherService.ts';
import {
  getStudioMediaPath,
  getVoiceStudioStatus,
  synthesizeWithVoiceStudio,
} from './server/services/voiceStudioTtsService.ts';
import { getFfmpegStatus } from './server/services/reelRendererService.ts';
import {
  deleteSavedChartinkScan,
  formatChartinkTelegramHtml,
  loadSavedChartinkScans,
  runChartinkBacktest,
  runChartinkScan,
  saveChartinkScan,
} from './server/services/chartinkScannerService.ts';
import type { ChartinkBacktestParams, ChartinkGroup, ChartinkUniverse } from './shared/chartinkRuleTypes.ts';
import {
  REEL_THEME_CONFIG,
  SMART_VOICE_OPTIONS,
  type ReelVisualTheme,
} from './server/services/reelVoiceRouter.ts';
import {
  isElevenLabsConfigured,
  synthesizeWithElevenLabs,
} from './server/services/elevenLabsTtsService.ts';
import { applyStockPatches, validateSyncPayload, verifySyncSecret } from './src/server/syncValidation.ts';
import { computeHierarchyRankings, computeVgmRankings, validateAndBuildPeerComparison } from './server/engines/vgmEngine.ts';
import {
  createHealthAndBreadthRouter,
  createRequestLatencyLogger,
} from './server/routes/healthAndBreadthRoutes.ts';
import {
  computeCategoryAverages,
  computeFundOverlapComparison,
  computeHistoricalSipXirr,
  computeInvertedStockMfOwnership,
  computeMutualFundStarRatings,
  computePortfolioTracker4M,
  computeRollingReturns,
} from './server/engines/mfEngine.ts';
import {
  computeAggregatedDebtHoldings,
  fetchRupeevestManagerFlows,
  fetchRupeevestNavHistory,
  fetchRupeevestPortfolioTracker,
  fetchRupeevestScreenerSchemes,
  fetchRupeevestStockMfOwnership,
  validateNseTicker,
  validateRupeevestSchemeCode,
} from './server/services/rupeevestService.ts';
import {
  getOrComputeHoldings4M,
  getOrComputeOverlapMatrix,
  getOrComputeRollingReturns,
  getOrComputeSipXirr,
  getPrecomputedMfMaster,
} from './server/services/mfPrecomputeService.ts';
import {
  ensureHistoricalRrgBackfill,
  getRrgPlaybackWithAutoBackfill,
  startRrgDailySnapshotScheduler,
  triggerManualRrgCapture,
  validatePlaybackTimeframe,
} from './server/services/rrgSnapshotService.ts';
import {
  buildDeterministicBaselineReport,
  buildReportCacheKey,
  generateInstitutionalReportWithGemini,
} from './server/ai/reportGenerator.ts';
import { extractSotpSegmentsWithGemini } from './server/ai/sotpExtractor.ts';
import {
  buildInitialSotpModel,
  getConglomerateProfile,
} from './src/data/conglomerateRegistry.ts';
import { computeSotpValuation } from './src/utils/sotpEngine.ts';
import type { SotpModelRecord } from './src/types/sotp.ts';
import { runValuationWorkbench } from './server/engines/valuationEngine.ts';
import { extractManagementGuidanceWithGemini } from './server/ai/guidanceExtractor.ts';
import { analyzeNewsHeadlineWithGemini } from './server/ai/newsAnalyzer.ts';
import { fetchLiveNewsWire } from './server/services/newsWireService.ts';
import { fetchOfficialFnoBanList } from './server/services/fnoBanService.ts';
import { getBuiltUpCycleSnapshot } from './server/engines/builtUpCycleEngine.ts';
import { getCalmZoneSnapshot } from './server/engines/calmZoneEngine.ts';
import {
  getConfluenceAndGamePlanSnapshot,
  getStage2TimeMachine,
  getStockVerdict,
} from './server/engines/confluenceVerdictEngine.ts';
import { getIndexContributionAndAdSnapshot } from './server/engines/indexContributionEngine.ts';
import { runPairBacktest, scanPairOpportunities } from './server/engines/pairTradingEngine.ts';
import { getResultAndSeasonalityAnalysis } from './server/engines/resultAnalysisEngine.ts';
import {
  computeMcxAtmStraddleEstimate,
  computeMcxFuturesPnl,
  getMcxFnoDeskSnapshot,
} from './server/engines/mcxFnoEngine.ts';
import { getReplayBars, listReplayContracts } from './server/engines/optionReplayService.ts';
import {
  ensureOrchestratorWebhookToken,
  handleTradingViewWebhook,
} from './server/services/algoOrchestrator.ts';
import { upstoxWebSocketManager } from './server/services/upstoxWebSocketService.ts';
import {
  getAltronMtfBundleWithBars,
  getCachedAltronCombinedRows,
  getMarketAwareExpiryMs,
  runAltronServerBacktest,
  scanAltronCombinedUniverse,
  scanWatchlistWithAltron,
} from './server/services/altronService.ts';
import {
  recordBtstAlertsFromScan,
  runAltronBtstPerformanceReview,
} from './server/services/altronBtstReviewService.ts';
import { buildOrRefreshAltronQuantJournal } from './server/services/altronQuantJournalService.ts';
import {
  getCachedHilegaScanRows,
  scanHilegaMilegaUniverse,
  seedHilegaScanCacheRows,
  type HilegaTimeframe,
} from './server/services/hilegaMilegaService.ts';
import {
  getHilegaUniverseCounts,
  normalizeHilegaUniverse,
  resolveHilegaUniverseStocks,
} from './server/services/hilegaUniverseResolver.ts';
import {
  buildHilegaReviewReport,
  inferSideFromSignal,
  recordHilegaAlertsFromScan,
} from './server/services/hilegaReviewService.ts';
import {
  buildOrRefreshHilegaQuantJournal,
  runHilegaServerBacktest,
} from './server/services/hilegaQuantJournalService.ts';
import {
  getHmBackfillStatusSnapshot,
  getHmOptionHistorySummary,
  listHmOptionSignalsFiltered,
  recordHmOptionSignalsFromScan,
  serializeHmOptionSignalsToCsv,
  startHmExpiryHistoricalBackfill,
  syncHmOptionHistoryFromLifecycle,
} from './server/services/hilegaOptionHistoryService.ts';
import {
  enrichLifecycleTradesWithLocalIntel,
  getClosedOptionBackfillStatus,
  getHmLifecycleReport,
  ingestHmLifecycleSignalsFromScan,
  refreshOpenHmLifecycleMarks,
  replayHmLifecycleSignals,
  startClosedOptionBackfill,
  stopClosedOptionBackfill,
} from './server/services/hilegaLifecycleService.ts';
import {
  getFuturesBackfillStatus,
  getFuturesWarehouseStatus,
  startFuturesBackfill,
  stopFuturesBackfill,
  syncFuturesContractMaster,
} from './server/services/futuresWarehouseService.ts';
import {
  getFuturesBasisAndOiRadar,
  getFuturesDeskSnapshot,
  getFuturesQuantJournal,
  getInstrumentHeadToHead,
  rebuildFuturesSignalsFromLocalDb,
} from './server/services/futuresDeskService.ts';
import { enrichTradesWithNearFutures } from './server/services/futuresTradeEnricher.ts';
import type { FuturesEngineScope } from './server/db/futuresWarehouseDb.ts';
import { normalizeHilegaMode } from './server/engines/hilegaMilegaEngine.ts';
import { assertAllowedIndexOiSymbol } from './server/engines/indexOiEngine.ts';
import {
  getNiftyIndexDeskSnapshot,
  runNiftyIndexBacktestService,
} from './server/services/niftyIndexService.ts';
import { getMacroCycleSnapshot, computeBeerRatio } from './server/services/macroCycleService.ts';
import { getOrBackfillValuationPercentiles, recordLiveValuationSnapshots } from './server/services/valuationHistoryService.ts';
import { computeMarketBreadthInternals } from './server/engines/breadthAndDerivativesEngine.ts';
import {
  getGfsAnalysisForSymbol,
  scanWatchlistWithGfs,
} from './server/services/gfsService.ts';
import {
  getDynamicFnoTickers,
  isNiftyFnoTicker,
  setDynamicFnoTickers,
} from './src/data/nseUniverses.ts';
import {
  getPoolStatusSafe,
  removeBrokerSession,
  upsertBrokerSession,
  upsertManyBrokerSessions,
} from './server/services/brokerSessionPool.ts';
import {
  buildQuickFnoContractsSummary,
  getDynamicFnoUnderlyings,
  getFnoUniverseDiff,
  isAnyFnoEligibleSymbol,
} from './server/services/fnoInstrumentResolver.ts';
import {
  buildRebasedCommoditySeries,
  getCommodityMarginImpactPanel,
} from './server/engines/commodityEngine.ts';
import { computeBfsiValuation } from './server/engines/forensicEngine.ts';
import {
  applyNlScreenerPills,
  NL_SCREENER_PRESETS,
  parseNaturalLanguageScreen,
} from './server/ai/nlScreener.ts';
import {
  formatCopilotApiError,
  getDeskCopilotQuotaStatus,
  isQuotaOrRateLimitError,
  normalizeAudioMimeType,
  runDeskCopilotChat,
  runDeskCopilotStream,
  synthesizeDeskVoiceReply,
  transcribeDeskVoiceCommand,
  validateCopilotRequest,
} from './server/ai/deskCopilot.ts';
import { attachDeskCopilotLiveVoiceServer } from './server/ai/deskCopilotLive.ts';
import { runFactorBacktest } from './server/engines/backtestEngine.ts';
import {
  compareLiveVgmBaskets,
  computeLiveBasketPerformance,
} from './server/engines/basketEngine.ts';
import {
  getChartOhlcvDataset,
  getIndexQuotesSnapshot,
  getUdfConfig,
  getUdfHistory,
  getUdfMarks,
  getUdfSymbolInfo,
  isOfficialTvLibraryInstalled,
  searchUdfSymbols,
} from './server/services/chartDataService.ts';
import { brokerTrafficController } from './server/services/brokerTrafficController.ts';
import {
  getWarehouseCoverageMatrix,
  getWarehouseStats,
} from './server/db/ohlcvWarehouseDb.ts';
import { getSetupAnalyticsStats } from './server/db/setupAnalyticsDb.ts';
import {
  getMaterializationStatus,
  runOfflineMaterialization,
} from './server/services/setupMaterializerService.ts';
import {
  queryAltronHilegaConfluence,
  queryLocalSetupAnalytics,
  type AnalyticsGroupBy,
} from './server/services/localAnalyticsQueryService.ts';
import {
  applyOiSnapshotToLifecycle,
  generateApexBrief,
  getApexDeskSnapshot,
  getChronologicalApexAudit,
  getEdgeDeskQuantJournal,
  getHeadToHeadAnalytics,
  getSessionWindowAnalytics,
  runOptionSlSweep,
  type SizingRecommendation,
  type SlExitSplitPreset,
} from './server/services/apexDeskService.ts';
import {
  getVrpAlphaCurve,
  getThetaSymbolDetail,
  runThetaShortSlSweep,
  scanIvAndVrp,
} from './server/services/ivScannerService.ts';
import type { SellerVerdict, VrpRegime } from './server/engines/ivScannerEngine.ts';
import {
  getBrokerIvHistory,
  getBrokerIvStatus,
  runBrokerIvSnapshotBatch,
  setLastSeenUpstoxToken,
  startBrokerIvEodScheduler,
} from './server/services/brokerIvSnapshotService.ts';
import {
  decidePendingCard,
  getOrchestratorReadiness,
  getOrchestratorStatus,
  runOrchestratorBarCloseTick,
  applyOrchestratorPreset,
  ORCHESTRATOR_PRESETS,
  recalcOrchestratorPreview,
  resetPaperLedger,
  sendTestTelegramPing,
  squareOffAllPaperPositions,
  startAlgoOrchestratorScheduler,
  updateOrchestratorConfig,
  type OrchestratorPresetId,
} from './server/services/algoOrchestrator.ts';
import { wsCandleRecorder } from './server/services/wsCandleRecorder.ts';
import { normalizeSessionCutoff } from './shared/sessionWindow.ts';
import {
  clampMaxHoldDays,
  clampSlPct,
  normalizeJournalTimeframe,
  parseAndValidateTargetLadder,
  parseFuturesTargetLadder,
  type FuturesTargetMode,
} from './shared/quantTargetPresets.ts';
import { ohlcvWarmupService, type WarmupUniverse } from './server/services/ohlcvWarmupService.ts';
import { runTechnicalScanBatch } from './server/services/technicalScanService.ts';
import { fetchWatchlist5dBackfill } from './server/services/watchlistBackfillService.ts';
import {
  evaluateForwardDeploymentsTick,
  runStrategyBatchBacktest,
  squareOffForwardTrade,
} from './server/services/strategyBacktestService.ts';
import {
  fetchFyersQuotesBatch,
  fyersRateLimiter,
} from './server/services/fyersRateLimiter.ts';
import { NIFTY_50_TICKERS, NIFTY_FNO_TICKERS } from './src/data/nseUniverses.ts';
import { buildFyersWsSymbolList } from './src/utils/liveTickBarUpdater.ts';
import {
  evaluateSingleStrategyOnSymbol,
  executeFnoBasketOrder,
  fetchLiveOptionChainAndExpiries,
  fetchMultiExpiryTermStructure,
  verifyBrokerConnection,
} from './server/services/fnoBrokerService.ts';
import {
  exchangeFivePaisaRequestToken,
  fetchFivePaisaPortfolio,
} from './server/services/fivePaisaService.ts';
import { askCompanyFilings, QA_AUDIT_PRESETS } from './server/ai/filingQaEngine.ts';
import { parseExchangeAnnouncement } from './server/ai/announcementParser.ts';
import {
  generateSocialContentWithGemini,
} from './server/ai/socialContentEngine.ts';
import {
  runEditorialAutopilotForDay,
  runFullWeekEditorialAutopilot,
} from './server/ai/carouselAutopilot.ts';
import {
  generateVoiceoverScriptWithGemini,
  isValidVoiceName,
  synthesizeVoiceoverWithGeminiTts,
  VOICE_CATALOG,
} from './server/ai/videoStudioEngine.ts';
import {
  buildInitialArchiveVaultStore,
  buildLocalBackupBundle,
  executeArchiveSweep,
  filterExpiredRestoredArchives,
  getArchiveVaultStatusSnapshot,
  restoreArchiveManifest,
  type ArchiveVaultStore,
} from './server/services/driveArchive.ts';
import { requireOwner, type OwnerAuthenticatedRequest } from './server/middleware/requireOwner.ts';
import { requireTier, type EntitledRequest } from './server/middleware/requireTier.ts';
import { startDbMaintenanceScheduler } from './server/db/maintenanceService.ts';
import { shutdownReadPool } from './server/db/readPool.ts';
import { createRateLimiter, requireAuthenticatedUser } from './server/middleware/requireAuth.ts';
import { createTelegramRouter } from './server/routes/telegramRoutes.ts';
import { createBillingRouter } from './server/routes/billingRoutes.ts';
import { createTelemetryRouter } from './server/routes/telemetryRoutes.ts';
import { createPublicShowcaseRouter } from './server/routes/publicShowcaseRoutes.ts';
import { getHmLifecycleDb } from './server/db/hilegaLifecycleDb.ts';
import { createIntelligenceRouter } from './server/routes/intelligenceRoutes.ts';
import { createClientDataRouter } from './server/routes/clientDataRoutes.ts';
import { createNiftyExpiryRouter } from './server/routes/niftyExpiryRoutes.ts';
import { createSuite5Router } from './server/routes/suite5Routes.ts';
import { createOrb15mSleeveRouter } from './server/routes/orb15mSleeveRoutes.ts';
import { createAlertHubRouter } from './server/routes/alertHubRoutes.ts';
import { startNiftyExpiryAlphaScheduler } from './server/services/niftyExpiryAlphaService.ts';
import { startGiftNiftyScheduler } from './server/services/giftNiftyService.ts';
import { startPremarketShockScheduler } from './server/services/premarketShockService.ts';
import { startAlertMonitorScheduler } from './server/services/alertMonitorService.ts';
import { telegramBotService } from './server/services/telegramBotService.ts';
import { SOCIAL_STYLES } from './src/data/socialStudioSeed.ts';
import { countArticleWords, sanitizeLogoDataUrl } from './src/utils/ownerAccess.ts';
import { countWords, detectFilingMetadataFromText } from './src/utils/filingsUtils.ts';
import {
  exportFilledCarouselPdf,
  getTemplateMasterAssetUrl,
  getTodayPublishingDay,
  hydrateTemplatePageCount,
  WEEKLY_EDITORIAL_SCHEDULE,
} from './src/utils/pdfTemplateEngine.ts';
import type {
  AutopilotQueueOverride,
  BrandPreset,
  CommodityTimeframe,
  CompanyDocType,
  CompanyDocument,
  CustomPdfTemplate,
  GeneratedSocialPost,
  MarketDataset,
  PublishingDay,
  QaAuditPresetId,
  SocialPostStyleId,
} from './src/types/market.ts';
import type {
  InstitutionalReport,
  ReportStyle,
  ReportType,
  UploadedPdfAttachment,
} from './src/types/research.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DIST_DIR = path.resolve(__dirname, 'dist');
const HAS_DIST_INDEX = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const IS_DEV_SCRIPT = process.env.npm_lifecycle_event === 'dev';
const IS_PROD =
  !IS_DEV_SCRIPT &&
  (process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && HAS_DIST_INDEX));

// Lazy-initialized singleton references so container startup never blocks or times out
let cachedFirebaseConfig: { projectId?: string; firestoreDatabaseId?: string } | null | undefined;
let cachedDataset: MarketDataset | null = null;
let cachedGenAi: GoogleGenAI | null | undefined;
let cachedTtsGenAi: GoogleGenAI | null | undefined;
const cachedInstitutionalReports = new Map<string, InstitutionalReport>();
const cachedSotpModels = new Map<string, SotpModelRecord>();

function getIstTimestamp(): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(new Date())
    .replace(',', '') + ' IST';
}

function getLazyFirebaseMetadata(): { projectId?: string; firestoreDatabaseId?: string } | null {
  if (cachedFirebaseConfig !== undefined) return cachedFirebaseConfig;
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      cachedFirebaseConfig = {
        projectId: parsed.projectId,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
      return cachedFirebaseConfig;
    }
  } catch {
    // Non-fatal: continue with null metadata
  }
  cachedFirebaseConfig = null;
  return cachedFirebaseConfig;
}

function getLazyGenAiClient(): GoogleGenAI | null {
  if (cachedGenAi !== undefined) return cachedGenAi;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    cachedGenAi = null;
    return null;
  }
  cachedGenAi = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGenAi;
}

function getLazyTtsGenAiClient(): GoogleGenAI | null {
  if (cachedTtsGenAi !== undefined) return cachedTtsGenAi;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    cachedTtsGenAi = null;
    return null;
  }
  cachedTtsGenAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedTtsGenAi;
}

let cachedArchiveVault: ArchiveVaultStore | null = null;

function buildEmptyLiveDataset(): MarketDataset {
  const nowIso = new Date().toISOString();
  return {
    asOfDate: nowIso.slice(0, 10),
    syncedAtIso: nowIso,
    syncedAtIst: getIstTimestamp(),
    source: 'LIVE_NSE_YAHOO_AMFI',
    feedTimestamps: [],
    tape: [],
    commoditiesExtended: [],
    stocks: [],
    fiiDiiFlows: [],
    deals: [],
    calendars: [],
    news: [],
    mutualFunds: [],
    stockMfOwnership: {},
    companyDocuments: [],
    reg30Disclosures: [],
    alerts: [],
    reports: [],
    defaultPortfolio: {
      id: 'indus-live-core',
      name: `${BRAND.name} Core Nifty 500 Live Portfolio`,
      benchmark: 'NIFTY 500',
      holdings: [],
      watchlist: [],
      savedScreens: [],
      updatedAtIso: nowIso,
    },
    brandPresets: [],
    generatedPosts: [],
    customPdfTemplates: [],
    scheduledCarousels: [],
    autopilotQueue: [],
  };
}

function getOrCreateDataset(): MarketDataset {
  if (!cachedDataset) {
    cachedDataset = buildEmptyLiveDataset();
  }
  return cachedDataset;
}

function getOrCreateArchiveVault(): ArchiveVaultStore {
  if (!cachedArchiveVault) {
    cachedArchiveVault = buildInitialArchiveVaultStore(getOrCreateDataset());
  }
  return cachedArchiveVault;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const allowedOriginsRaw = (process.env.ALLOWED_ORIGINS || '').trim();
    if (allowedOriginsRaw && req.headers.origin) {
      const allowed = new Set(
        allowedOriginsRaw.split(',').map((s) => s.trim()).filter(Boolean)
      );
      if (allowed.has(req.headers.origin)) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  app.use(createRequestLatencyLogger());
  app.use(express.json({ limit: '18mb' }));

  // Lightweight zero-dependency gzip compression for JSON & text responses (>= 1 KB)
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept) || req.path === '/api/live-ticks-stream') {
      next();
      return;
    }

    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      try {
        if (res.headersSent || res.getHeader('Content-Encoding')) {
          return origJson(body);
        }
        const jsonStr = JSON.stringify(body);
        if (jsonStr.length < 1024) {
          return origJson(body);
        }
        const rawBuf = Buffer.from(jsonStr, 'utf8');
        // Compress large payloads asynchronously so large endpoints never block the Node event loop
        if (rawBuf.length >= 262_144) {
          zlib.gzip(rawBuf, (err, compressed) => {
            if (res.headersSent) return;
            if (err || !compressed) {
              origJson(body);
              return;
            }
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Length', String(compressed.length));
            res.send(compressed);
          });
          return res;
        }
        const compressed = zlib.gzipSync(rawBuf);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', String(compressed.length));
        return res.send(compressed);
      } catch {
        return origJson(body);
      }
    };
    next();
  });

  const aiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 20, keyPrefix: 'ai' });
  const computeRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    keyPrefix: 'compute',
  });

  // 1. Health, live status & breadth/derivatives router
  app.use(
    '/api',
    createHealthAndBreadthRouter({
      host: HOST,
      port: PORT,
      getIstTimestamp,
      getFirebaseMetadata: getLazyFirebaseMetadata,
      getLiveApiMetrics,
      getCachedDataset: () => cachedDataset,
      getOrCreateDataset,
      getWsRecorderHealth: () => {
        const s = wsCandleRecorder.getStatus();
        return {
          enabled: s.enabled,
          marketOpenNow: s.marketOpenNow,
          lastTickAgeSec: s.lastTickAgeSec,
          stallWarning: s.stallWarning,
          activeSymbols: s.activeSymbols,
          barsFlushed: s.barsFlushed,
          optionBarsFlushed: s.optionBarsFlushed,
        };
      },
    })
  );

  // Hydrate live cached ~500 Nifty 500 dataset for all /api/* routes (0 API calls on cache hit)
  app.use('/api', async (req, _res, next) => {
    if (req.path === '/health' || req.path === '/live-status') {
      next();
      return;
    }
    try {
      const live = await getLiveMarketDataset();
      cachedDataset = live;
    } catch (err) {
      console.error('[LiveMarket] Live market fetch warning:', err instanceof Error ? err.message : err);
    }
    next();
  });

  // Pre-compressed slim boot snapshot memoization (~60 MB raw -> ~710 KB gzipped, 0ms CPU on repeat loads)
  let memoSnapshotSig = '';
  let memoSnapshotJsonStr = '';
  let memoSnapshotGzip: Buffer | null = null;

  function buildSlimBootSnapshotJsonStr(dataset: ReturnType<typeof getOrCreateDataset>): {
    sig: string;
    jsonStr: string;
    gzip: Buffer;
  } {
    const sig = [
      dataset.syncedAtIso,
      dataset.stocks.length,
      dataset.fiiDiiFlows.length,
      dataset.deals.length,
      dataset.news.length,
      dataset.alerts.length,
      dataset.calendars.length,
    ].join('|');

    if (sig === memoSnapshotSig && memoSnapshotJsonStr && memoSnapshotGzip) {
      return { sig, jsonStr: memoSnapshotJsonStr, gzip: memoSnapshotGzip };
    }

    // Keep summary + 4M trend per stock for screener/stage/playbooks while stripping 47 MB of scheme holders arrays
    const slimOwnership: Record<string, (typeof dataset.stockMfOwnership)[string]> = {};
    if (dataset.stockMfOwnership) {
      for (const [ticker, val] of Object.entries(dataset.stockMfOwnership)) {
        if (!val) continue;
        slimOwnership[ticker] = {
          ...val,
          holders: [],
        };
      }
    }

    const slimPayload = {
      ...dataset,
      mutualFunds: [],
      stockMfOwnership: slimOwnership,
      brandPresets: [],
      generatedPosts: [],
      customPdfTemplates: [],
      scheduledCarousels: [],
      autopilotQueue: [],
    };
    const jsonStr = JSON.stringify(slimPayload);
    const gzip = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'));
    memoSnapshotSig = sig;
    memoSnapshotJsonStr = jsonStr;
    memoSnapshotGzip = gzip;
    return { sig, jsonStr, gzip };
  }

  // 2. Read-optimized slim market snapshot endpoint (~710 KB gzip vs 60 MB raw; MF universe & per-stock holders lazy-load on demand)
  app.get('/api/market-snapshot', async (req, res) => {
    try {
      const dataset = await getLiveMarketDataset();
      cachedDataset = dataset;
      const { jsonStr, gzip } = buildSlimBootSnapshotJsonStr(dataset);
      const accept = String(req.headers['accept-encoding'] || '');
      res.setHeader('Cache-Control', 'private, max-age=15');
      if (/\bgzip\b/i.test(accept)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', String(gzip.length));
        res.status(200).send(gzip);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(200).send(jsonStr);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to fetch live Nifty 500 market data.',
      });
    }
  });

  // 2a. Live FII/DII Cash Provisional, FII F&O Derivatives & NSE/BSE Bulk Deals endpoint
  app.get('/api/fii-dii-flows', async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const universe = cachedDataset?.stocks ?? [];
      const payload = await fetchLiveFiiDiiAndDeals(universe, forceRefresh);
      if (payload.flows.length > 0 || payload.deals.length > 0) {
        updateCachedFiiDiiAndDeals(payload.flows, payload.deals, payload.sourceLabel);
        if (cachedDataset) {
          cachedDataset = {
            ...cachedDataset,
            fiiDiiFlows: payload.flows.length > 0 ? payload.flows : cachedDataset.fiiDiiFlows,
            deals: payload.deals.length > 0 ? payload.deals : cachedDataset.deals,
          };
        }
      }
      res.status(200).json({
        ok: true,
        ...payload,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch live FII/DII flows.',
      });
    }
  });

  // 2b. On-demand 1-call deep fundamental + 4Y audited forensic enrichment for ANY Nifty 500 ticker
  app.get('/api/stocks/:ticker/live-detail', async (req, res) => {
    const ticker = String(req.params.ticker || '').trim().toUpperCase();
    if (!/^[A-Z0-9&-]{1,24}$/.test(ticker)) {
      res.status(400).json({ error: 'Invalid NSE ticker symbol.' });
      return;
    }
    try {
      const stock = await getOrEnrichLiveStockDetail(ticker);
      if (!stock) {
        res.status(404).json({ error: `Ticker ${ticker} not found in live Nifty 500 universe.` });
        return;
      }
      res.status(200).json({ ok: true, stock });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch deep fundamentals.',
      });
    }
  });

  // 3. Live Nifty 500 refresh endpoint (replaces demo seeding with real live NSE/Yahoo/AMFI sync)
  const handleLiveSyncRoute = async (_req: express.Request, res: express.Response) => {
    try {
      const fresh = await getLiveMarketDataset({ forceRefresh: true });
      cachedDataset = fresh;
      const metrics = getLiveApiMetrics();
      res.status(200).json({
        ok: true,
        source: fresh.source,
        liveCounts: {
          stocks: fresh.stocks.length,
          tape: fresh.tape.length,
          commodities: fresh.commoditiesExtended.length,
          calendars: fresh.calendars.length,
          news: fresh.news.length,
          mutualFunds: fresh.mutualFunds.length,
          alerts: fresh.alerts.length,
          deepEnriched: metrics.deepEnrichedCount,
          httpCallsUsed: metrics.lastRefreshHttpCalls,
        },
        syncedAtIst: fresh.syncedAtIst,
        dataset: {
          ...fresh,
          brandPresets: [],
          generatedPosts: [],
          customPdfTemplates: [],
          scheduledCarousels: [],
          autopilotQueue: [],
        },
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Live Nifty 500 refresh failed.',
      });
    }
  };

  app.post('/api/live-sync', handleLiveSyncRoute);
  app.post('/api/seed-demo', handleLiveSyncRoute);

  // 3b. Expand universe to All NSE (~2,000+ equities) on demand (memoized gzip)
  let memoAllNseSig = '';
  let memoAllNseJson = '';
  let memoAllNseGzip: Buffer | null = null;

  app.get('/api/universe/nse-all', async (req, res) => {
    try {
      let dataset = getOrCreateDataset();
      if (dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }
      const force = req.query.refresh === '1';
      const result = await getExtendedAllNseStocks(dataset.stocks, force);
      const sig = `${result.totalCount}|${result.addedCount}|${result.stocks[0]?.updatedAtIso ?? ''}`;
      if (force || sig !== memoAllNseSig || !memoAllNseJson || !memoAllNseGzip) {
        memoAllNseJson = JSON.stringify({
          ok: true,
          addedCount: result.addedCount,
          totalCount: result.totalCount,
          stocks: result.stocks,
        });
        memoAllNseGzip = await new Promise<Buffer>((resolve, reject) =>
          zlib.gzip(Buffer.from(memoAllNseJson, 'utf8'), (err, buf) =>
            err || !buf ? reject(err ?? new Error('gzip failed')) : resolve(buf)
          )
        );
        memoAllNseSig = sig;
      }
      const accept = String(req.headers['accept-encoding'] || '');
      res.setHeader('Cache-Control', 'private, max-age=30');
      if (/\bgzip\b/i.test(accept)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', String(memoAllNseGzip.length));
        res.status(200).send(memoAllNseGzip);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(200).send(memoAllNseJson);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to expand All-NSE universe.',
      });
    }
  });

  // 3c & 3d. Modularized Telegram Smart Alert & Two-Tier Bot Router
  app.use('/api', createTelegramRouter());

  // 3e. Multi-Tier SaaS Subscription & Billing Router (excl. 18% GST)
  app.use('/api/billing', createBillingRouter());

  // 3f. First-Party Usage Telemetry & Single-Device Lock Router
  app.use('/api', createTelemetryRouter());

  // 3g. Public Read-Only Track Record Showcase (zero PII, cached 5m)
  app.use('/api/public', createPublicShowcaseRouter());

  // 3h. 4-Pillar Intelligence Router (Global Pulse, Market Regime, Macro Transmission, Stock Synthesis)
  app.use('/api/intelligence', createIntelligenceRouter(() => cachedDataset ?? buildEmptyLiveDataset()));
  // 3i. Multi-Tenant Client Data Platform (Freshness SLA, API Keys, Whitelisted Read Views, NL Query)
  app.use('/api/data-platform', createClientDataRouter());
  app.use('/api/nifty-expiry', createNiftyExpiryRouter(() => cachedDataset));
  app.use('/api/suite5', createSuite5Router());
  app.use('/api/algo/orb-sleeve', createOrb15mSleeveRouter());
  app.use('/api/alerts', createAlertHubRouter());

  // 4. Secret-protected external EOD / institutional data ingestion endpoint
  app.post('/api/sync-data', (req, res) => {
    const expectedSecret = process.env.INGESTION_SYNC_SECRET;
    if (!expectedSecret || expectedSecret.trim().length < 8) {
      res.status(503).json({
        error: 'INGESTION_SYNC_SECRET is not configured on the server.',
      });
      return;
    }

    const headerSecret =
      (req.headers['x-sync-secret'] as string | undefined) ??
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : undefined);

    if (!verifySyncSecret(headerSecret, expectedSecret)) {
      res.status(401).json({ error: 'Unauthorized ingestion sync token.' });
      return;
    }

    const validation = validateSyncPayload(req.body);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const current = getOrCreateDataset();
    const updatedStocks = computeVgmRankings(applyStockPatches(current.stocks, validation.stockPatches));
    const ist = getIstTimestamp();
    cachedDataset = {
      ...current,
      asOfDate: validation.asOfDate ?? current.asOfDate,
      syncedAtIst: ist,
      syncedAtIso: new Date().toISOString(),
      source: 'SYNC_INGESTION',
      stocks: updatedStocks,
    };
    setCachedMemoryDataset(cachedDataset);

    res.status(200).json({
      ok: true,
      patchedCount: validation.stockPatches.length,
      syncedAtIst: ist,
    });
  });

  // 4b. Deterministic Zacks-inspired VGM Matrix endpoint (always live Nifty 500 universe)
  app.get('/api/rankings/vgm', async (req, res) => {
    try {
      let dataset = getOrCreateDataset();
      if (dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }
      const sectorFilter = typeof req.query.sector === 'string' ? req.query.sector.trim() : '';
      const gradeFilter = typeof req.query.grade === 'string' ? req.query.grade.trim().toUpperCase() : '';

      const ranked = computeVgmRankings(dataset.stocks).filter((s) => {
        if (sectorFilter && sectorFilter !== 'ALL' && s.sector !== sectorFilter) return false;
        if (gradeFilter && gradeFilter !== 'ALL' && s.vgmGrade !== gradeFilter) return false;
        return true;
      });

      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: dataset.source,
        count: ranked.length,
        weights: { value: 1 / 3, growth: 1 / 3, momentum: 1 / 3 },
        stocks: ranked,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to compute live VGM rankings.',
      });
    }
  });

  // 4c. Live 4-Tier Screener.in Hierarchy & RRG Rankings endpoint
  app.get('/api/rankings/hierarchy', async (_req, res) => {
    try {
      let dataset = getOrCreateDataset();
      if (dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }
      const hierarchy = computeHierarchyRankings(dataset.stocks);
      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: dataset.source,
        stockCount: dataset.stocks.length,
        weights: { relativeStrength: 0.4, breadth: 0.3, earningsGrowth: 0.3 },
        vgmWeights: { value: 1 / 3, growth: 1 / 3, momentum: 1 / 3 },
        ...hierarchy,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to compute live hierarchy rankings.',
      });
    }
  });

  // 4c-2. RRG Historical & Intraday Snapshots / Time-Lapse Playback (5m / 15m / 1h / 1M / 1Q / 1Y)
  app.get('/api/rrg/snapshots', async (req, res) => {
    try {
      const timeframe = validatePlaybackTimeframe(req.query.timeframe);
      const force = req.query.force === '1' || req.query.force === 'true';
      let dataset = getOrCreateDataset();
      if (dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }
      const playback = await getRrgPlaybackWithAutoBackfill(dataset.stocks, timeframe, force);
      res.status(200).json(playback);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load RRG historical snapshots.',
      });
    }
  });

  // 4c-3. Manual RRG Daily Snapshot Capture (rate-limited, persists to daily store)
  app.post('/api/rrg/snapshots/capture', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const timeframe = validatePlaybackTimeframe(req.body?.timeframe ?? req.query.timeframe);
      let dataset = getOrCreateDataset();
      if (dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }
      await ensureHistoricalRrgBackfill(dataset.stocks);
      const { snapshot, rateLimited } = triggerManualRrgCapture(dataset.stocks);
      const playback = await getRrgPlaybackWithAutoBackfill(dataset.stocks, timeframe, true);
      res.status(200).json({
        ok: true,
        rateLimited,
        snapshot,
        playback,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to capture RRG snapshot.',
      });
    }
  });

  // 4d. Strict Same-Sector Peer Compare API Guard (GET & POST) with on-demand parallel deep hydration
  const handlePeerCompare = async (req: express.Request, res: express.Response) => {
    try {
      const dataset = getOrCreateDataset();
      const isPost = req.method === 'POST';
      const primary = isPost
        ? String(req.body?.primary ?? '')
        : String(req.query.primary ?? '');
      const peersRaw = isPost
        ? Array.isArray(req.body?.peers)
          ? req.body.peers.map((p: unknown) => String(p ?? ''))
          : []
        : typeof req.query.peers === 'string' && req.query.peers.trim().length > 0
        ? req.query.peers.split(',')
        : [];
      const sameIndustryOnly = isPost
        ? Boolean(req.body?.sameIndustryOnly)
        : req.query.sameIndustry === 'true' || req.query.sameIndustryOnly === 'true';

      const initial = validateAndBuildPeerComparison(
        dataset.stocks,
        primary,
        peersRaw,
        sameIndustryOnly
      );

      if (!initial.ok) {
        res.status(initial.status).json({ error: initial.error });
        return;
      }

      const basketTickers = [
        initial.data.primary.ticker,
        ...initial.data.peers.map((p) => p.ticker),
      ];
      await enrichPeersBatch(basketTickers);

      const hydratedDataset = getOrCreateDataset();
      const hydrated = validateAndBuildPeerComparison(
        hydratedDataset.stocks,
        primary,
        peersRaw,
        sameIndustryOnly
      );

      if (!hydrated.ok) {
        res.status(hydrated.status).json({ error: hydrated.error });
        return;
      }

      res.status(200).json(hydrated.data);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to build live peer comparison.',
      });
    }
  };

  app.get('/api/peer-compare', handlePeerCompare);
  app.post('/api/peer-compare', handlePeerCompare);

  // Helper: preserve official RupeeVest star ratings when schemes come from RupeeVest Live
  const ensureRatedSchemes = (schemes: ReturnType<typeof getOrCreateDataset>['mutualFunds']) => {
    if (schemes.length > 0 && schemes[0]?.dataSource === 'rupeevest') {
      return schemes;
    }
    return computeMutualFundStarRatings(schemes);
  };

  // 4e. Precomputed Bi-Monthly RupeeVest Mutual Fund Master Screener API
  app.get('/api/mutual-funds', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const master = await getPrecomputedMfMaster({
        forceRefresh,
        stocks: dataset.stocks,
        fallbackSchemes: dataset.mutualFunds,
      });

      if (master.schemes.length > 0) {
        dataset.mutualFunds = master.schemes;
        dataset.stockMfOwnership = master.stockMfOwnership;
      }

      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const minStars = Number(req.query.minStars) || 0;
      const minAum = Number(req.query.minAum) || 0;
      const maxTer = Number(req.query.maxTer) || 0;

      const filtered = master.schemes.filter((m) => {
        if (category && category !== 'ALL' && m.category !== category) return false;
        if (minStars > 0 && (m.starRating === null || m.starRating < minStars)) return false;
        if (minAum > 0 && m.aumCr < minAum) return false;
        if (maxTer > 0 && m.expenseRatio > maxTer) return false;
        return true;
      });

      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: master.source,
        lastSyncedIso: master.lastSyncedIso,
        nextSyncDueIso: master.nextSyncDueIso,
        disclosureMonth: master.disclosureMonth ?? 'Latest',
        isStale: Boolean(master.isStale),
        cacheHit: master.cacheHit,
        count: filtered.length,
        totalUniverse: master.schemes.length,
        categoryAverages: master.categoryAverages,
        stockMfOwnership: master.stockMfOwnership,
        schemes: filtered,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load mutual fund screener data.',
      });
    }
  });

  // 4e-sync. Explicit RupeeVest Live Sync Endpoint (refreshes 15-day precomputed cache on demand)
  app.post('/api/mutual-funds/sync', async (_req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const master = await getPrecomputedMfMaster({
        forceRefresh: true,
        stocks: dataset.stocks,
        fallbackSchemes: dataset.mutualFunds,
      });
      const managerFlows = await fetchRupeevestManagerFlows(true).catch(() => null);
      const debtHoldings = computeAggregatedDebtHoldings(master.schemes);
      if (master.schemes.length === 0) {
        res.status(502).json({ error: 'RupeeVest screener returned no schemes. Please retry shortly.' });
        return;
      }
      dataset.mutualFunds = master.schemes;
      dataset.stockMfOwnership = master.stockMfOwnership;
      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: master.source,
        lastSyncedIso: master.lastSyncedIso,
        nextSyncDueIso: master.nextSyncDueIso,
        disclosureMonth: master.disclosureMonth ?? 'Latest',
        isStale: Boolean(master.isStale),
        usedFallbackCache: Boolean(master.usedFallbackCache),
        liveError: master.liveError,
        totalUniverse: master.schemes.length,
        categoryAverages: master.categoryAverages,
        stockMfOwnership: master.stockMfOwnership,
        managerFlows,
        debtHoldings,
        schemes: master.schemes,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'RupeeVest live sync failed.',
      });
    }
  });

  // 4e-debt. Aggregated Debt, Misc (Derivatives / Pref / MF Units) & Cash (TREPS / NCA) Held by MFs
  app.get('/api/mutual-funds/debt-holdings', async (_req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const master = await getPrecomputedMfMaster({
        forceRefresh: false,
        stocks: dataset.stocks,
        fallbackSchemes: dataset.mutualFunds,
      });
      const payload = computeAggregatedDebtHoldings(master.schemes);
      res.status(200).json({ ok: true, ...payload });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load Debt Held by MFs.',
      });
    }
  });

  // 4e-flows. RupeeVest Monthly "Stocks Attracting Fund Managers" & "Stocks Seeing Selling Pressure"
  app.get('/api/mutual-funds/manager-flows', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const payload = await fetchRupeevestManagerFlows(forceRefresh);
      res.status(200).json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load Fund Manager monthly flows.',
      });
    }
  });

  // 4f. Mutual Fund Rolling Returns API (1Y / 3Y / 5Y) — Precomputed & Cached
  app.post('/api/mutual-funds/rolling', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rated = ensureRatedSchemes(dataset.mutualFunds);
      const rawCodes = Array.isArray(req.body?.schemeCodes)
        ? (req.body.schemeCodes as unknown[])
            .map((c) => String(c ?? '').trim())
            .filter(Boolean)
            .slice(0, 5)
        : [];
      const windowRaw = Number(req.body?.windowYears);
      const windowYears: 1 | 3 | 5 = windowRaw === 1 || windowRaw === 5 ? windowRaw : 3;
      const targetCodes = rawCodes.length > 0 ? rawCodes : rated.slice(0, 3).map((s) => s.schemeCode);

      const { result, cacheHit } = await getOrComputeRollingReturns(rated, targetCodes, windowYears);
      res.status(200).json({
        source: cacheHit ? 'RupeeVest Precomputed Cache' : 'RupeeVest Live NAV History',
        cacheHit,
        ...result,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to compute rolling returns.',
      });
    }
  });

  // 4g. Historical Monthly SIP XIRR Calculator API (1Y-10Y + Step-Up %) — Precomputed & Cached
  app.post('/api/mutual-funds/sip-xirr', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rated = ensureRatedSchemes(dataset.mutualFunds);
      const code = typeof req.body?.schemeCode === 'string' ? req.body.schemeCode.trim() : '';
      const scheme = rated.find((s) => s.schemeCode === code) ?? rated[0];
      if (!scheme) {
        res.status(404).json({ error: 'No mutual fund schemes available for SIP XIRR.' });
        return;
      }
      const monthlySipInr = Math.max(500, Math.min(10_000_000, Number(req.body?.monthlySipInr) || 25000));
      const tenureYears = Math.max(1, Math.min(10, Number(req.body?.tenureYears) || 5));
      const annualStepUpPct = Math.max(0, Math.min(50, Number(req.body?.annualStepUpPct) || 0));

      const { result, cacheHit } = await getOrComputeSipXirr(
        scheme,
        monthlySipInr,
        tenureYears,
        annualStepUpPct
      );
      res.status(200).json({
        source: cacheHit ? 'RupeeVest Precomputed Cache' : 'RupeeVest Live NAV History',
        cacheHit,
        ...result,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to compute historical SIP XIRR.',
      });
    }
  });

  // 4h. MF Portfolio Tracker (Precomputed 4-Month RupeeVest Holdings Diff & Sector/Cash Shifts)
  app.get('/api/mutual-funds/:schemeCode/holdings-4m', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawCode = String(req.params.schemeCode ?? '').trim();
      const scheme = dataset.mutualFunds.find(
        (m) => m.schemeCode.toUpperCase() === rawCode.toUpperCase()
      );
      if (!scheme) {
        res.status(404).json({ error: `Mutual fund scheme "${rawCode}" not found.` });
        return;
      }

      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const { topHoldings, tracker, cacheHit } = await getOrComputeHoldings4M(
        scheme,
        dataset.stocks,
        forceRefresh
      );

      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: cacheHit ? 'RupeeVest Precomputed Cache' : 'RupeeVest Live Portfolio Tracker',
        cacheHit,
        topHoldings,
        ...tracker,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load 4-month portfolio holdings.',
      });
    }
  });

  // 4i. Live Reverse Stock-to-MF Ownership (RupeeVest Mutual Fund Holdings Across All Indian AMCs)
  app.get('/api/stocks/:ticker/mf-ownership', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const decoded = decodeURIComponent(String(req.params.ticker ?? '')).trim().toUpperCase();
      const ticker = validateNseTicker(decoded);
      if (!ticker) {
        res.status(400).json({ error: 'Invalid stock ticker format.' });
        return;
      }

      const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

      const liveOwnership = await fetchRupeevestStockMfOwnership(
        ticker,
        stock,
        dataset.mutualFunds,
        forceRefresh
      );

      if (liveOwnership) {
        dataset.stockMfOwnership[ticker] = liveOwnership;
        res.status(200).json({
          asOfDate: dataset.asOfDate,
          source: 'RupeeVest Live Mutual Fund Holdings',
          ownership: liveOwnership,
        });
        return;
      }

      // Fallback to inverted desk map if stock has no RupeeVest fincode match
      const ownershipMap =
        dataset.stockMfOwnership && Object.keys(dataset.stockMfOwnership).length > 0
          ? dataset.stockMfOwnership
          : computeInvertedStockMfOwnership(dataset.stocks, dataset.mutualFunds);
      const record = ownershipMap[ticker];
      if (!record) {
        res.status(404).json({ error: `Stock ticker "${ticker}" not found in Nifty 500 desk universe.` });
        return;
      }
      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: 'stock_mf_ownership',
        ownership: record,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load stock mutual fund ownership.',
      });
    }
  });

  // 4j. Fund Compare & Pairwise Weighted Portfolio Overlap Matrix (2 to 5 funds, Precomputed & Cached)
  app.post('/api/mutual-funds/overlap', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawCodes: string[] = Array.isArray(req.body?.schemeCodes)
        ? (req.body.schemeCodes as unknown[]).map((c) => String(c ?? '').trim()).filter(Boolean)
        : [];
      const uniqueCodes: string[] = Array.from(new Set(rawCodes));
      if (uniqueCodes.length < 2 || uniqueCodes.length > 5) {
        res.status(400).json({ error: 'Select between 2 and 5 mutual fund schemes for overlap comparison.' });
        return;
      }

      const { result, cacheHit } = await getOrComputeOverlapMatrix(
        dataset.mutualFunds,
        uniqueCodes,
        dataset.stocks
      );
      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: cacheHit ? 'RupeeVest Precomputed Cache' : 'RupeeVest Live Portfolio Holdings',
        cacheHit,
        ...result,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to compute portfolio overlap.',
      });
    }
  });

  // 4k. Forward Intelligence: Deterministic Interactive DCF & Reverse DCF Workbench API
  app.post('/api/valuation/dcf', (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock || !stock.forwardIntelligence) {
      res.status(404).json({ error: `Stock "${ticker}" not found in Nifty 500 desk universe.` });
      return;
    }

    const fundamentals = stock.forwardIntelligence.fundamentals;
    const rawAssumptions = req.body?.assumptions ?? {};
    const mergedAssumptions = {
      revenueCagr5yPct:
        rawAssumptions.revenueCagr5yPct !== undefined
          ? Number(rawAssumptions.revenueCagr5yPct)
          : fundamentals.defaultAssumptions.revenueCagr5yPct,
      targetEbitdaMarginPct:
        rawAssumptions.targetEbitdaMarginPct !== undefined
          ? Number(rawAssumptions.targetEbitdaMarginPct)
          : fundamentals.defaultAssumptions.targetEbitdaMarginPct,
      waccPct:
        rawAssumptions.waccPct !== undefined
          ? Number(rawAssumptions.waccPct)
          : fundamentals.defaultAssumptions.waccPct,
      terminalGrowthPct:
        rawAssumptions.terminalGrowthPct !== undefined
          ? Number(rawAssumptions.terminalGrowthPct)
          : fundamentals.defaultAssumptions.terminalGrowthPct,
      exitEvEbitdaMultiple:
        rawAssumptions.exitEvEbitdaMultiple !== undefined
          ? Number(rawAssumptions.exitEvEbitdaMultiple)
          : fundamentals.defaultAssumptions.exitEvEbitdaMultiple,
    };

    const valuation = runValuationWorkbench(fundamentals, stock.cmp, mergedAssumptions);
    res.status(200).json({
      ticker: stock.ticker,
      cmp: stock.cmp,
      fundamentals,
      valuation,
    });
  });

  // 4k-2. Institutional Forensics, BFSI Polymorphic Metrics, 5Y Valuation Bands & 4Q Shareholding API
  app.get('/api/stocks/:ticker/forensics', (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = decodeURIComponent(String(req.params.ticker ?? '')).trim().toUpperCase();
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock || !stock.forensicProfile) {
      res.status(404).json({ error: `Forensic profile for "${ticker}" not found.` });
      return;
    }
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      ticker: stock.ticker,
      companyName: stock.name,
      sector: stock.sector,
      cmp: stock.cmp,
      forensicProfile: stock.forensicProfile,
    });
  });

  // 4k-3. Polymorphic BFSI Valuation Model API (P/B vs RoE Regression + Excess Return + Peer P/ABV)
  app.post('/api/valuation/bfsi', (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock || !stock.forensicProfile?.isBfsi || !stock.forensicProfile.bfsiMetrics) {
      res.status(400).json({ error: `Ticker "${ticker}" is not a BFSI coverage stock.` });
      return;
    }

    const overrides = {
      sustainableRoePct:
        req.body?.sustainableRoePct !== undefined ? Number(req.body.sustainableRoePct) : undefined,
      costOfEquityPct:
        req.body?.costOfEquityPct !== undefined ? Number(req.body.costOfEquityPct) : undefined,
      terminalGrowthPct:
        req.body?.terminalGrowthPct !== undefined ? Number(req.body.terminalGrowthPct) : undefined,
    };

    const valuation = computeBfsiValuation(
      stock,
      stock.forensicProfile.bfsiMetrics,
      dataset.stocks,
      overrides
    );
    res.status(200).json({
      ticker: stock.ticker,
      cmp: stock.cmp,
      bfsiMetrics: stock.forensicProfile.bfsiMetrics,
      bfsiValuation: valuation,
    });
  });

  // 4l. Forward Intelligence: AI Management Guidance & Capex Delivery Extractor (gemini-3.8-flash -> gemini-3.5-flash-lite)
  app.post('/api/ai/guidance-extract', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock) {
      res.status(404).json({ error: `Stock "${ticker}" not found in Nifty 500 desk universe.` });
      return;
    }

    const filingText =
      typeof req.body?.filingText === 'string' ? req.body.filingText.trim().slice(0, 14000) : undefined;
    const pdfBase64 =
      typeof req.body?.pdfBase64 === 'string' ? req.body.pdfBase64.trim() : undefined;
    const pdfName =
      typeof req.body?.pdfName === 'string' ? req.body.pdfName.trim().slice(0, 120) : undefined;

    if (pdfBase64) {
      const approxBytes = Math.round((pdfBase64.length * 3) / 4);
      if (approxBytes > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Uploaded concall/filing PDF exceeds 10 MB limit.' });
        return;
      }
    }

    const ai = getLazyGenAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini API key is not configured in Settings > Secrets on the server. Pre-seeded desk guidance log remains active.',
      });
      return;
    }

    try {
      const extracted = await extractManagementGuidanceWithGemini(ai, {
        stock,
        filingText,
        pdfBase64,
        pdfName,
      });
      const ist = getIstTimestamp();

      // Update cached server dataset so subsequent Stock Detail & Deep Dive views reflect the freshly parsed guidance
      if (stock.forwardIntelligence) {
        stock.forwardIntelligence = {
          ...stock.forwardIntelligence,
          guidanceRows: extracted.guidanceRows,
          lastParsedAtIst: ist,
          lastParsedSource: extracted.sourceLabel,
        };
      }

      // Refresh any cached stock research reports for this ticker so Deep Dive reflects updated guidance
      for (const style of ['standard', 'deep_dive'] as const) {
        const key = buildReportCacheKey('stock', stock.ticker, style);
        const rep = cachedInstitutionalReports.get(key);
        if (rep) {
          rep.section4.managementGuidanceTracker = extracted.guidanceRows;
        }
      }

      res.status(200).json({
        ok: true,
        ticker: stock.ticker,
        modelUsed: extracted.modelUsed,
        attemptsUsed: extracted.attemptsUsed,
        parsedAtIst: ist,
        sourceLabel: extracted.sourceLabel,
        guidanceRows: extracted.guidanceRows,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to parse concall/filing guidance.';
      const is429 = /429|RESOURCE_EXHAUSTED|quota|rate/i.test(rawMsg);
      res.status(is429 ? 429 : 502).json({
        error: is429
          ? 'Gemini API rate limit reached across gemini-3.8-flash and gemini-3.5-flash-lite after 3 exponential retries (2s, 4s, 8s). Existing desk guidance log remains active.'
          : rawMsg,
      });
    }
  });

  // 4m. Macro Economic Calendar (flows_and_events/calendars) & Scored News Wire (market_news) endpoints
  app.get('/api/macro-calendar', (_req, res) => {
    const dataset = getOrCreateDataset();
    const existingMacroIds = new Set(
      dataset.calendars.filter((c) => c.category === 'MACRO').map((c) => c.id)
    );
    const seedMacro = buildMacroPolicyCalendarEvents().filter((e) => !existingMacroIds.has(e.id));
    const mergedEvents = [...seedMacro, ...dataset.calendars];
    const macroEvents = mergedEvents.filter((c) => c.category === 'MACRO');
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      source: 'flows_and_events/calendars',
      macroCount: macroEvents.length,
      totalEvents: mergedEvents.length,
      events: mergedEvents,
    });
  });

  // 4m-1. Zero-API Q3 FY27 Earnings Season Command Center Board + Telegram Digest
  app.get('/api/calendars/earnings-board', (_req, res) => {
    try {
      const dataset = getOrCreateDataset();
      res.status(200).json(buildEarningsBoardSnapshot(dataset));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to build earnings board.',
      });
    }
  });

  app.post('/api/calendars/earnings-digest/telegram', requireOwner, async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const board = buildEarningsBoardSnapshot(dataset);
      const portfolioTickers = Array.isArray(req.body?.portfolioTickers)
        ? req.body.portfolioTickers.map((x: unknown) => String(x || '').trim().toUpperCase()).filter(Boolean)
        : [];
      const daysAhead = Number.isFinite(Number(req.body?.daysAhead))
        ? Math.max(1, Math.min(45, Number(req.body.daysAhead)))
        : 14;
      const html = formatEarningsTelegramDigest(board, portfolioTickers, daysAhead);
      const ownerIds = telegramBotService.getConfig().ownerChatIds ?? [];
      if (ownerIds.length === 0) {
        return res.status(400).json({ ok: false, error: 'No owner Telegram chat IDs configured.' });
      }
      let sentTo = 0;
      let lastError: string | undefined;
      for (const cid of ownerIds) {
        const r = await telegramBotService.sendHtmlMessage(cid, html);
        if (r.ok) sentTo++;
        else lastError = r.error;
      }
      return res.status(sentTo > 0 ? 200 : 500).json({
        ok: sentTo > 0,
        sentTo,
        error: sentTo > 0 ? undefined : lastError,
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to send earnings digest.',
      });
    }
  });

  app.get('/api/news-impact', async (req, res) => {
    const dataset = getOrCreateDataset();
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const wire = await fetchLiveNewsWire(dataset.stocks, forceRefresh);
      const seenHeadlines = new Set<string>();
      const merged: typeof dataset.news = [];

      const customItems = dataset.news.filter((n) => n.isCustomAnalyzed);
      const seedItems = dataset.news.filter((n) => !n.isCustomAnalyzed);

      for (const item of [...customItems, ...wire.items, ...seedItems]) {
        const key = item.headline.trim().toLowerCase().slice(0, 72);
        if (seenHeadlines.has(key)) continue;
        seenHeadlines.add(key);
        merged.push(item);
      }

      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: 'market_news_live_wire',
        lastSyncedIso: wire.lastSyncedIso,
        activeSourcesCount: wire.activeSourcesCount,
        totalSourcesConfigured: wire.totalSourcesConfigured,
        sourceCounts: wire.sourceCounts,
        count: merged.length,
        items: merged,
      });
    } catch {
      res.status(200).json({
        asOfDate: dataset.asOfDate,
        source: 'market_news',
        lastSyncedIso: new Date().toISOString(),
        activeSourcesCount: 0,
        totalSourcesConfigured: 15,
        sourceCounts: {},
        count: dataset.news.length,
        items: dataset.news,
      });
    }
  });

  // 4m-3. Official NSE F&O Ban List & MWPL Radar
  app.get('/api/fno/ban-list', async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await fetchOfficialFnoBanList(forceRefresh);
    res.status(200).json(data);
  });

  // 4m-5a. Instant cache-only lookup for Altron Combined rows (0 network/broker calls)
  app.post('/api/altron/cached-scan', (req, res) => {
    try {
      const tickers: string[] = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const result = getCachedAltronCombinedRows({ tickers, brokerMeta: brokerConfig });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Cached Altron lookup failed.',
      });
    }
  });

  // 4m-5. Altron Combined 15m ORB (5/6/7-Star) + 9-Star BTST/STBT Screener Scan
  app.post('/api/altron/combined-scan', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawStocks = Array.isArray(req.body?.stocks) ? req.body.stocks : undefined;
      const targetStocks: Array<{ ticker: string; sector?: string; cmp?: number }> =
        rawStocks && rawStocks.length > 0
          ? rawStocks.slice(0, 2500)
          : dataset.stocks.slice(0, 510).map((s) => ({
              ticker: s.ticker,
              sector: s.sector,
              cmp: s.cmp,
            }));

      const banRes = await fetchOfficialFnoBanList(false).catch(() => null);
      const bannedTickers = new Set<string>(
        (banRes?.inBan ?? []).map((b) => b.symbol.toUpperCase())
      );
      const nowMs = Date.now();
      const eventTickers = new Set<string>();
      for (const c of dataset.calendars) {
        if (!c.ticker) continue;
        const ts = Date.parse(c.date);
        if (Number.isFinite(ts) && ts >= nowMs - 86_400_000 && ts <= nowMs + 2 * 86_400_000) {
          eventTickers.add(c.ticker.toUpperCase());
        }
      }

      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const altronParams =
        req.body?.altronParams && typeof req.body.altronParams === 'object'
          ? req.body.altronParams
          : undefined;

      const result = await scanAltronCombinedUniverse({
        stocks: targetStocks,
        bannedTickers,
        eventTickers,
        brokerMeta: brokerConfig,
        altronParams,
      });
      if (result.rows && result.rows.length > 0) {
        recordBtstAlertsFromScan(result.rows);
      }
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Altron Combined scan failed.',
      });
    }
  });

  app.post('/api/altron/btst-review', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const targetDate =
        typeof req.body?.targetDate === 'string' && req.body.targetDate.trim()
          ? req.body.targetDate.trim()
          : undefined;
      const minStars =
        typeof req.body?.minStars === 'number' && Number.isFinite(req.body.minStars)
          ? Math.max(1, Math.min(9, Math.round(req.body.minStars)))
          : 6;
      const costPct =
        typeof req.body?.costPct === 'number' && Number.isFinite(req.body.costPct)
          ? Math.max(0, Math.min(2, req.body.costPct))
          : 0.1;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const rawStocks = Array.isArray(req.body?.stocks) ? req.body.stocks : undefined;
      const pool: Array<{ ticker: string; sector?: string }> =
        rawStocks && rawStocks.length > 0
          ? rawStocks.slice(0, 200)
          : dataset.stocks.slice(0, 120).map((s) => ({
              ticker: s.ticker,
              sector: s.sector,
            }));

      const review = await runAltronBtstPerformanceReview({
        stocks: pool,
        targetDate,
        minStars,
        costPct,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(review);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Altron BTST review failed.',
      });
    }
  });

  app.post('/api/altron/quant-journal', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const lookbackDays =
        typeof req.body?.lookbackDays === 'number' && Number.isFinite(req.body.lookbackDays)
          ? Math.max(5, Math.min(35, Math.round(req.body.lookbackDays)))
          : 15;
      const minOrbStars =
        req.body?.minOrbStars === 7 || req.body?.minOrbStars === 6 ? req.body.minOrbStars : 5;
      const minBtstStars =
        typeof req.body?.minBtstStars === 'number' && Number.isFinite(req.body.minBtstStars)
          ? Math.max(6, Math.min(9, Math.round(req.body.minBtstStars)))
          : 6;
      const costPct =
        typeof req.body?.costPct === 'number' && Number.isFinite(req.body.costPct)
          ? Math.max(0, Math.min(2, req.body.costPct))
          : 0.1;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const rawStocks = Array.isArray(req.body?.stocks) ? req.body.stocks : undefined;
      const pool: Array<{ ticker: string; sector?: string }> =
        rawStocks && rawStocks.length > 0
          ? rawStocks.slice(0, 80)
          : dataset.stocks.slice(0, 50).map((s) => ({
              ticker: s.ticker,
              sector: s.sector,
            }));

      const journal = await buildOrRefreshAltronQuantJournal({
        stocks: pool,
        lookbackDays,
        minOrbStars,
        minBtstStars,
        costPct,
        forceRefresh,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(journal);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Altron Quant Journal failed.',
      });
    }
  });

  // 4m-4. Dynamic F&O Universe from Connected Broker (Fyers / Upstox / Dhan)
  app.get('/api/fno/universe', async (_req, res) => {
    const data = await getDynamicFnoUnderlyings();
    if (data.ok && data.tickers.length > 50) {
      setDynamicFnoTickers(data.tickers, data.source);
    }
    const diff = await getFnoUniverseDiff(data.tickers);
    res.status(200).json({ ...data, diff });
  });
  app.post('/api/fno/universe', async (req, res) => {
    const brokerConfig =
      req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
        ? req.body.brokerConfig
        : undefined;
    const data = await getDynamicFnoUnderlyings(brokerConfig);
    if (data.ok && data.tickers.length > 50) {
      setDynamicFnoTickers(data.tickers, data.source);
    }
    const diff = await getFnoUniverseDiff(data.tickers);
    res.status(200).json({ ...data, diff });
  });

  // 4m-2. Corporate Actions Calendar endpoint (flows_and_events/calendars)
  app.get('/api/corporate-actions', (req, res) => {
    const dataset = getOrCreateDataset();
    const actionType = typeof req.query.actionType === 'string' ? req.query.actionType.trim().toUpperCase() : '';
    const sector = typeof req.query.sector === 'string' ? req.query.sector.trim() : '';
    const actions = dataset.calendars.filter((c) => {
      if (c.category !== 'CORP_ACTION') return false;
      if (actionType && actionType !== 'ALL' && c.corporateActionType !== actionType) return false;
      if (sector && sector !== 'ALL' && c.sector !== sector) return false;
      return true;
    });
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      source: 'flows_and_events/calendars',
      count: actions.length,
      actions,
    });
  });

  // 4m-3. Unified AI Natural-Language Screener endpoint (gemini-3.5-flash-lite + thinkingBudget: 0 + 4s timeout + deterministic fallback)
  app.get('/api/ai/nl-screen/presets', (_req, res) => {
    res.status(200).json({ presets: NL_SCREENER_PRESETS });
  });

  app.post('/api/ai/nl-screen', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const queryText = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (queryText.length < 3 || queryText.length > 320) {
      res.status(400).json({ error: 'Enter a natural-language screen query between 3 and 320 characters.' });
      return;
    }

    const dataset = getOrCreateDataset();
    const ai = getLazyGenAiClient();
    const parsed = await parseNaturalLanguageScreen(ai, queryText);
    const matching = applyNlScreenerPills(dataset.stocks, parsed.pills);

    res.status(200).json({
      ...parsed,
      matchingCount: matching.length,
      matchingTickers: matching.map((s) => s.ticker),
    });
  });

  // 4m-3a. AI Desk Copilot Quota & Cache Health Status (no secrets exposed)
  app.get('/api/ai/copilot/quota-status', requireAuthenticatedUser, (_req, res) => {
    res.status(200).json({ ok: true, status: getDeskCopilotQuotaStatus() });
  });

  // 4m-3b. AI Desk Copilot Chatbot (Lite-first model cascade + deterministic 0-quota rescue)
  app.post('/api/ai/copilot/chat', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const validated = validateCopilotRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const ai = getLazyGenAiClient();

    try {
      let dataset = getOrCreateDataset();
      if (!dataset.stocks || dataset.stocks.length === 0) {
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }

      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'].trim() : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'].trim() : undefined;
      const accessToken =
        typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'].trim() : undefined;

      const result = await runDeskCopilotChat({
        ai,
        messages: validated.messages,
        context: validated.context,
        depth: validated.depth,
        webSearch: validated.webSearch,
        localOnly: validated.localOnly,
        dataset,
        brokerMeta: apiKey && accessToken ? { brokerId, apiKey, accessToken } : undefined,
        deps: {
          hydrateDwmRsiIfNeeded: async (ds) => {
            const synced = await syncDwmRsiQuotes({ forceRefresh: false });
            ds.stocks = synced.stocks;
            if (cachedDataset) {
              cachedDataset = { ...cachedDataset, stocks: synced.stocks };
            }
          },
        },
      });

      res.status(200).json(result);
    } catch (err) {
      const status = isQuotaOrRateLimitError(err) ? 429 : 502;
      res.status(status).json({ error: formatCopilotApiError(err) });
    }
  });

  // 4m-3c. AI Desk Copilot Streaming SSE Endpoint (real-time tool progress + token streaming)
  app.post('/api/ai/copilot/stream', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const validated = validateCopilotRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const ai = getLazyGenAiClient();

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const emit = (payload: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      let dataset = getOrCreateDataset();
      if (!dataset.stocks || dataset.stocks.length === 0) {
        emit({ type: 'status', text: 'Loading live Nifty 500 market universe...' });
        dataset = await getLiveMarketDataset();
        cachedDataset = dataset;
      }

      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'].trim() : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'].trim() : undefined;
      const accessToken =
        typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'].trim() : undefined;

      await runDeskCopilotStream({
        ai,
        messages: validated.messages,
        context: validated.context,
        depth: validated.depth,
        webSearch: validated.webSearch,
        localOnly: validated.localOnly,
        dataset,
        brokerMeta: apiKey && accessToken ? { brokerId, apiKey, accessToken } : undefined,
        deps: {
          hydrateDwmRsiIfNeeded: async (ds) => {
            emit({ type: 'status', text: 'Hydrating live Daily/Weekly/Monthly RSI(14)...' });
            const synced = await syncDwmRsiQuotes({ forceRefresh: false });
            ds.stocks = synced.stocks;
            if (cachedDataset) {
              cachedDataset = { ...cachedDataset, stocks: synced.stocks };
            }
          },
        },
        onEvent: (event) => {
          emit(event);
        },
      });
    } catch (err) {
      emit({ type: 'error', error: formatCopilotApiError(err) });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // 4m-3d. AI Desk Copilot Voice Command Transcription (gemini-3.5-transcribe)
  app.post('/api/ai/copilot/transcribe', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
    const activeTicker =
      typeof req.body?.activeTicker === 'string' ? req.body.activeTicker.trim().toUpperCase().slice(0, 30) : null;

    if (!audioBase64 || !normalizeAudioMimeType(mimeType)) {
      res.status(400).json({ error: 'Provide a valid base64 audio recording and supported audio MIME type.' });
      return;
    }

    // gemini-3.5-transcribe requires v1beta (SDK 3.x defaults to v1).
    const ai = getLazyTtsGenAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Voice transcription requires GEMINI_API_KEY configured on the server.',
      });
      return;
    }

    try {
      const result = await transcribeDeskVoiceCommand({
        ai,
        audioBase64,
        mimeType,
        activeTicker,
      });
      res.status(200).json(result);
    } catch (err) {
      const status = isQuotaOrRateLimitError(err) ? 429 : 502;
      res.status(status).json({ error: formatCopilotApiError(err) });
    }
  });

  // 4m-3e. AI Desk Copilot Spoken Reply Synthesis (gemini-3.8-flash-lite-tts via v1beta)
  app.post('/api/ai/copilot/speak', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voiceName = typeof req.body?.voiceName === 'string' ? req.body.voiceName.trim() : 'Kore';

    if (text.length < 2 || text.length > 6000) {
      res.status(400).json({ error: 'Provide text between 2 and 6000 characters to synthesize.' });
      return;
    }

    const ttsAi = getLazyTtsGenAiClient();
    if (!ttsAi) {
      res.status(503).json({
        error: 'Voice playback requires GEMINI_API_KEY configured on the server.',
      });
      return;
    }

    try {
      const result = await synthesizeDeskVoiceReply({
        ttsAi,
        text,
        voiceName,
      });
      res.status(200).json(result);
    } catch (err) {
      const status = isQuotaOrRateLimitError(err) ? 429 : 502;
      res.status(status).json({ error: formatCopilotApiError(err) });
    }
  });

  // 4m-4. Quantitative Factor & VGM Strategy Backtester endpoint
  app.post('/api/backtest/run', (req, res) => {
    const dataset = getOrCreateDataset();
    const result = runFactorBacktest(dataset.stocks, {
      universe: 'NIFTY_500',
      rebalance: req.body?.rebalance,
      topN: req.body?.topN,
      rankingFactor: req.body?.rankingFactor,
      above200DmaFilter: req.body?.above200DmaFilter,
      horizon: req.body?.horizon,
    });
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      ...result,
    });
  });

  // 4m-5. Institutional Document Vault & 'Ask the Filings' Q&A Engine
  app.get('/api/company-documents', (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.query.ticker === 'string' ? req.query.ticker.trim().toUpperCase() : '';
    const docType = typeof req.query.docType === 'string' ? req.query.docType.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const docs = dataset.companyDocuments.filter((d) => {
      if (ticker && ticker !== 'ALL' && d.ticker.toUpperCase() !== ticker) return false;
      if (docType && docType !== 'ALL' && d.docType !== docType) return false;
      if (
        q &&
        !d.ticker.toLowerCase().includes(q) &&
        !d.companyName.toLowerCase().includes(q) &&
        !d.title.toLowerCase().includes(q) &&
        !d.fiscalQuarter.toLowerCase().includes(q) &&
        !d.extractedText.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    res.status(200).json({
      asOfDate: dataset.asOfDate,
      source: 'company_documents',
      count: docs.length,
      presets: QA_AUDIT_PRESETS,
      documents: docs,
    });
  });

  app.post('/api/company-documents', requireAuthenticatedUser, computeRateLimiter, (req, res) => {
    const dataset = getOrCreateDataset();
    const extractedText =
      typeof req.body?.extractedText === 'string' ? req.body.extractedText.trim() : '';
    if (extractedText.length < 25) {
      res.status(400).json({
        error: 'Provide at least 25 characters of extracted filing or concall transcript text.',
      });
      return;
    }

    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 120) : undefined;
    const autoMeta = detectFilingMetadataFromText(extractedText, fileName);

    const ticker =
      typeof req.body?.ticker === 'string' && req.body.ticker.trim().length > 0
        ? req.body.ticker.trim().toUpperCase().slice(0, 24)
        : autoMeta.ticker;
    const matchedStock = dataset.stocks.find((s) => s.ticker === ticker);
    const companyName =
      typeof req.body?.companyName === 'string' && req.body.companyName.trim().length > 0
        ? req.body.companyName.trim().slice(0, 100)
        : matchedStock?.name ?? autoMeta.companyName;

    const validDocTypes: CompanyDocType[] = [
      'Concall Transcript',
      'Investor Presentation',
      'Annual Report',
      'Credit Rating',
      'Exchange Filing',
    ];
    const docType: CompanyDocType = validDocTypes.includes(req.body?.docType as CompanyDocType)
      ? (req.body.docType as CompanyDocType)
      : autoMeta.docType;

    const fiscalQuarter =
      typeof req.body?.fiscalQuarter === 'string' && req.body.fiscalQuarter.trim().length > 0
        ? req.body.fiscalQuarter.trim().slice(0, 24)
        : autoMeta.fiscalQuarter;

    const filingDate =
      typeof req.body?.filingDate === 'string' && req.body.filingDate.trim().length > 0
        ? req.body.filingDate.trim().slice(0, 32)
        : new Intl.DateTimeFormat('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          }).format(new Date());

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim().length > 0
        ? req.body.title.trim().slice(0, 160)
        : `${fiscalQuarter} ${docType} — ${ticker}`;

    const ingestionMode =
      req.body?.ingestionMode === 'PDF_UPLOAD' ? 'PDF_UPLOAD' : 'DIRECT_PASTE';

    const newDoc: CompanyDocument = {
      id: `doc_${ticker.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}`,
      ticker,
      companyName,
      docType,
      fiscalQuarter,
      filingDate,
      title,
      sourceExchange:
        req.body?.sourceExchange === 'BSE' ||
        req.body?.sourceExchange === 'CRISIL / ICRA' ||
        req.body?.sourceExchange === 'IR Portal'
          ? req.body.sourceExchange
          : 'NSE',
      extractedText: extractedText.slice(0, 180000),
      wordCount: countWords(extractedText.slice(0, 180000)),
      ingestionMode,
      fileName,
      visibility: 'public_desk',
      updatedAtIso: new Date().toISOString(),
    };

    dataset.companyDocuments = [newDoc, ...dataset.companyDocuments].slice(0, 100);
    res.status(201).json({ ok: true, document: newDoc });
  });

  app.post('/api/company-documents/qa', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const presetId = typeof req.body?.presetId === 'string' ? (req.body.presetId as QaAuditPresetId) : undefined;
    const presetMeta = QA_AUDIT_PRESETS.find((p) => p.id === presetId);
    const question =
      typeof req.body?.question === 'string' && req.body.question.trim().length >= 4
        ? req.body.question.trim().slice(0, 420)
        : presetMeta?.question ?? '';

    if (!ticker || !question) {
      res.status(400).json({ error: 'Provide a valid ticker and analyst question or audit preset.' });
      return;
    }

    const docId = typeof req.body?.docId === 'string' ? req.body.docId.trim() : '';
    const companyDocs = dataset.companyDocuments.filter(
      (d) => d.ticker.toUpperCase() === ticker
    );
    // Prioritize selected document first if docId provided, while keeping prior quarters for QoQ comparison
    const orderedDocs = docId
      ? [
          ...companyDocs.filter((d) => d.id === docId),
          ...companyDocs.filter((d) => d.id !== docId),
        ]
      : companyDocs;

    const ai = getLazyGenAiClient();
    const result = await askCompanyFilings(ai, {
      ticker,
      question,
      presetId,
      documents: orderedDocs,
    });

    res.status(200).json(result);
  });

  // 4m-6. Unified 7-Stream SEBI Reg. 30, M&A Annexure-A & KMP Form C Disclosures + Sub-Second AI Parser
  app.get('/api/reg30-disclosures', (req, res) => {
    const dataset = getOrCreateDataset();
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const exchange = typeof req.query.exchange === 'string' ? req.query.exchange.trim().toUpperCase() : '';
    const ticker = typeof req.query.ticker === 'string' ? req.query.ticker.trim().toUpperCase() : '';
    const impact = typeof req.query.impact === 'string' ? req.query.impact.trim().toUpperCase() : '';

    const items = dataset.reg30Disclosures.filter((d) => {
      if (category && category !== 'ALL' && d.category !== category) return false;
      if (exchange && exchange !== 'ALL' && d.exchange !== exchange) return false;
      if (ticker && ticker !== 'ALL' && d.ticker.toUpperCase() !== ticker) return false;
      if (impact && impact !== 'ALL' && d.impact !== impact) return false;
      return true;
    });

    res.status(200).json({
      asOfDate: dataset.asOfDate,
      source: 'flows_and_events/reg30_disclosures',
      count: items.length,
      disclosures: items,
    });
  });

  app.post('/api/parse-announcement', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
    if (rawText.length < 12 || rawText.length > 6000) {
      res.status(400).json({
        error: 'Paste raw BSE/NSE filing text between 12 and 6,000 characters.',
      });
      return;
    }

    const exchangeHint =
      req.body?.exchange === 'BSE' ? 'BSE' : req.body?.exchange === 'NSE' ? 'NSE' : undefined;

    const dataset = getOrCreateDataset();
    const ai = getLazyGenAiClient();
    const parsed = await parseExchangeAnnouncement(ai, rawText, exchangeHint);

    // Non-blocking in-memory stream append (client triggers fire-and-forget Firestore sync)
    dataset.reg30Disclosures = [parsed.disclosure, ...dataset.reg30Disclosures].slice(0, 100);

    res.status(200).json(parsed);
  });

  // 4n. Commodity & Input-Cost Margin Tracker endpoints (commodities Firestore mirror)
  app.get('/api/commodities', (_req, res) => {
    const dataset = getOrCreateDataset();
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      source: 'commodities',
      count: dataset.commoditiesExtended.length,
      commodities: dataset.commoditiesExtended,
      impactPanels: dataset.commoditiesExtended.map((c) =>
        getCommodityMarginImpactPanel(c, dataset.stocks)
      ),
    });
  });

  app.get('/api/commodities/mcx-fno', (req, res) => {
    try {
      const usdInr = Number(req.query.usdInr);
      res.status(200).json(getMcxFnoDeskSnapshot({ usdInr: Number.isFinite(usdInr) ? usdInr : undefined }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to load MCX F&O desk.' });
    }
  });

  app.post('/api/commodities/mcx-fno/calc', (req, res) => {
    const b = req.body ?? {};
    res.status(200).json(
      computeMcxFuturesPnl({
        symbol: String(b.symbol ?? 'GOLDM'),
        side: b.side === 'SHORT' ? 'SHORT' : 'LONG',
        entryPrice: Number(b.entryPrice ?? 0),
        exitPrice: Number(b.exitPrice ?? 0),
        lots: Number(b.lots ?? 1),
      })
    );
  });

  app.post('/api/commodities/mcx-fno/straddle', (req, res) => {
    const b = req.body ?? {};
    res.status(200).json(
      computeMcxAtmStraddleEstimate({
        symbol: String(b.symbol ?? 'CRUDEOIL'),
        futuresPrice: Number(b.futuresPrice ?? 6000),
        ivPct: Number(b.ivPct ?? 30),
        dteDays: Number(b.dteDays ?? 14),
      })
    );
  });

  app.get('/api/commodities/rebased', (req, res) => {
    const dataset = getOrCreateDataset();
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids : 'lme_zinc,brent_crude,usd_inr';
    const selectedIds = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    const rawTf = String(req.query.timeframe ?? '3M').toUpperCase();
    const timeframe: CommodityTimeframe =
      rawTf === '1M' || rawTf === '3M' || rawTf === '6M' || rawTf === '1Y' ? rawTf : '3M';

    res.status(200).json({
      asOfDate: dataset.asOfDate,
      timeframe,
      selectedIds,
      series: buildRebasedCommoditySeries(dataset.commoditiesExtended, selectedIds, timeframe),
    });
  });

  // 5. Server-side Gemini News Impact AI scoring endpoint (gemini-3.8-flash -> gemini-3.5-flash-lite + 3x backoff)
  app.post('/api/ai/news-impact', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const headline = typeof req.body?.headline === 'string' ? req.body.headline.trim() : '';
    const source =
      typeof req.body?.source === 'string' && req.body.source.trim().length > 0
        ? req.body.source.trim().slice(0, 80)
        : 'NSE / BSE Institutional Filing';
    const targetTickers: string[] = Array.isArray(req.body?.targetTickers)
      ? (req.body.targetTickers as unknown[])
          .map((t) => String(t ?? '').trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 6)
      : [];

    if (headline.length < 10 || headline.length > 260) {
      res.status(400).json({ error: 'Headline must be between 10 and 260 characters.' });
      return;
    }

    const ai = getLazyGenAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets on the server.',
      });
      return;
    }

    const dataset = getOrCreateDataset();
    try {
      const analyzed = await analyzeNewsHeadlineWithGemini(ai, {
        headline,
        source,
        targetTickers,
        universeStocks: dataset.stocks,
        publishedAtIst: getIstTimestamp(),
      });
      analyzed.item.sourceCategory = 'AI_SCORED';

      // Prepend newly scored headline to server-side dataset cache
      dataset.news = [analyzed.item, ...dataset.news].slice(0, 50);

      res.status(200).json({
        ...analyzed.item,
        modelUsed: analyzed.modelUsed,
        attemptsUsed: analyzed.attemptsUsed,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to score news headline.';
      const is429 = /429|RESOURCE_EXHAUSTED|quota|rate/i.test(rawMsg);
      res.status(is429 ? 429 : 502).json({
        error: is429
          ? 'Gemini API rate limit reached across gemini-3.8-flash and gemini-3.5-flash-lite after 3 exponential retries (2s, 4s, 8s). Please retry shortly.'
          : rawMsg,
      });
    }
  });

  // 6. Server-side Gemini Research Studio Institutional Note Drafter
  app.post('/api/ai/research-report', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const angle = typeof req.body?.angle === 'string' ? req.body.angle.trim().slice(0, 240) : '';

    const dataset = getOrCreateDataset();
    const stock = dataset.stocks.find((s) => s.ticker === ticker);
    if (!stock) {
      res.status(400).json({ error: 'Select a valid Nifty 500 ticker from the desk universe.' });
      return;
    }

    const ai = getLazyGenAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets on the server.',
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: `Draft an institutional Indian equity research memo for ${stock.ticker} (${stock.name}, Sector: ${stock.sector}).
Key facts: CMP ₹${stock.cmp}, 1D ${stock.change1dPct}%, 1M ${stock.change1mPct}%, Fwd P/E ${stock.fwdPe}x, ROE ${stock.roePct}%, VGM Grade ${stock.vgmGrade} (Score ${stock.vgmScore}), Delivery ${stock.deliveryPct}%, Promoter Pledge ${stock.promoterPledgePct}%, Flags: ${stock.forensicFlags.join(', ') || 'None'}.
Desk focus: ${angle || 'Core earnings trajectory, valuation re-rating catalysts, and forensic risks.'}`,
        config: {
          systemInstruction:
            'You are a Managing Director of Institutional Equity Research in Mumbai. Be quantitative, objective, and crisp.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              rating: { type: Type.STRING, enum: ['OVERWEIGHT', 'NEUTRAL', 'UNDERWEIGHT'] },
              targetPrice: { type: Type.NUMBER },
              thesisSummary: { type: Type.STRING },
              keyRisks: { type: Type.STRING },
            },
            required: ['title', 'rating', 'targetPrice', 'thesisSummary', 'keyRisks'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.status(200).json({
        ticker: stock.ticker,
        cmpAtNote: stock.cmp,
        title: String(parsed.title ?? `${stock.ticker} Institutional Update`).slice(0, 170),
        rating: parsed.rating ?? 'OVERWEIGHT',
        targetPrice: Math.round(Number(parsed.targetPrice) || stock.cmp * 1.12),
        thesisSummary: String(parsed.thesisSummary ?? stock.thesisSummary).slice(0, 3800),
        keyRisks: String(parsed.keyRisks ?? 'Macro slowdown and margin compression.').slice(0, 1800),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate institutional note.';
      res.status(502).json({ error: message });
    }
  });

  // 7. Research Studio: Instant Cached Report / Deterministic Baseline lookup
  app.get('/api/research/report', (req, res) => {
    const dataset = getOrCreateDataset();
    const reportType: ReportType = req.query.type === 'sector' ? 'sector' : 'stock';
    const reportStyle: ReportStyle = req.query.style === 'standard' ? 'standard' : 'deep_dive';
    const target = typeof req.query.target === 'string' && req.query.target.trim().length > 0
      ? req.query.target.trim()
      : reportType === 'sector'
      ? 'Financial Services'
      : 'TCS';

    const cacheKey = buildReportCacheKey(reportType, target, reportStyle);
    const cached = cachedInstitutionalReports.get(cacheKey);
    if (cached) {
      res.status(200).json({
        cached: true,
        cacheSource: 'SERVER_GEMINI_CACHE',
        report: cached,
      });
      return;
    }

    const baseline = buildDeterministicBaselineReport(dataset, {
      reportType,
      target,
      reportStyle,
      savedSotpModel:
        reportType === 'stock'
          ? cachedSotpModels.get(target.trim().toUpperCase()) ?? null
          : null,
    });
    res.status(200).json({
      cached: false,
      cacheSource: 'DESK_BASELINE',
      report: baseline,
    });
  });

  // 7b. Sum-of-the-Parts (SOTP) Valuation & Multi-Segment Peer Comparison APIs
  app.get('/api/sotp/:ticker', (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = String(req.params.ticker || '').trim().toUpperCase();
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock) {
      res.status(404).json({ error: `Ticker "${ticker}" not found in live Nifty 500 universe.` });
      return;
    }

    const profile = getConglomerateProfile(ticker);
    const cachedModel = cachedSotpModels.get(ticker) ?? null;
    const model = cachedModel ?? buildInitialSotpModel(stock, dataset.stocks);
    const computed = computeSotpValuation(stock, model, dataset.stocks);

    res.status(200).json({
      ticker,
      isConglomerate: Boolean(profile),
      profile,
      cached: Boolean(cachedModel),
      model,
      computed,
    });
  });

  app.post('/api/sotp/extract', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const dataset = getOrCreateDataset();
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : '';
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock) {
      res.status(400).json({ error: 'Provide a valid Nifty 500 ticker for SOTP segment extraction.' });
      return;
    }

    const pdfBase64 =
      typeof req.body?.pdfBase64 === 'string' && req.body.pdfBase64.trim().length > 20
        ? req.body.pdfBase64.trim()
        : undefined;
    const pdfFileName =
      typeof req.body?.pdfFileName === 'string' ? req.body.pdfFileName.trim().slice(0, 140) : undefined;

    if (pdfBase64) {
      const approxBytes = Math.round((pdfBase64.length * 3) / 4);
      if (approxBytes > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Uploaded PDF exceeds the 10 MB size limit.' });
        return;
      }
    }

    const incomingModel =
      req.body?.currentModel && Array.isArray(req.body.currentModel.segments)
        ? (req.body.currentModel as SotpModelRecord)
        : cachedSotpModels.get(ticker) ?? null;

    const result = await extractSotpSegmentsWithGemini(getLazyGenAiClient(), {
      stock,
      allStocks: dataset.stocks,
      existingModel: incomingModel,
      pdfBase64,
      pdfFileName,
    });

    cachedSotpModels.set(ticker, result.model);
    // Invalidate cached stock reports so Research Studio picks up newly extracted SOTP immediately
    cachedInstitutionalReports.delete(buildReportCacheKey('stock', ticker, 'deep_dive'));
    cachedInstitutionalReports.delete(buildReportCacheKey('stock', ticker, 'standard'));

    const computed = computeSotpValuation(stock, result.model, dataset.stocks);
    res.status(200).json({
      ticker,
      model: result.model,
      computed,
      usedGemini: result.usedGemini,
      modelUsed: result.modelUsed,
      warning: result.warning,
    });
  });

  app.post('/api/sotp/save', requireAuthenticatedUser, computeRateLimiter, (req, res) => {
    const dataset = getOrCreateDataset();
    const rawModel = req.body?.model as SotpModelRecord | undefined;
    const ticker = typeof rawModel?.ticker === 'string' ? rawModel.ticker.trim().toUpperCase() : '';
    const stock = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock || !rawModel || !Array.isArray(rawModel.segments) || rawModel.segments.length === 0) {
      res.status(400).json({ error: 'Provide a valid SOTP model with at least one segment.' });
      return;
    }

    const sanitized: SotpModelRecord = {
      ...rawModel,
      ticker,
      companyName: stock.name,
      holdcoDiscountPct: Math.max(0, Math.min(60, Number(rawModel.holdcoDiscountPct) || 0)),
      segments: rawModel.segments.slice(0, 16),
      sources: Array.isArray(rawModel.sources) ? rawModel.sources.slice(0, 12) : [],
      updatedAtIso: new Date().toISOString(),
    };

    cachedSotpModels.set(ticker, sanitized);
    cachedInstitutionalReports.delete(buildReportCacheKey('stock', ticker, 'deep_dive'));
    cachedInstitutionalReports.delete(buildReportCacheKey('stock', ticker, 'standard'));

    const computed = computeSotpValuation(stock, sanitized, dataset.stocks);
    res.status(200).json({
      ok: true,
      model: sanitized,
      computed,
    });
  });

  // 8. Research Studio: Live Gemini API (gemini-3.8-flash -> gemini-2.5-flash) + Opt-In Search Grounding + Multimodal PDF Generation
  app.post('/api/research/generate', requireAuthenticatedUser, aiRateLimiter, async (req, res) => {
    const dataset = getOrCreateDataset();
    const reportType: ReportType = req.body?.reportType === 'sector' ? 'sector' : 'stock';
    const reportStyle: ReportStyle = req.body?.reportStyle === 'standard' ? 'standard' : 'deep_dive';
    const target = typeof req.body?.target === 'string' ? req.body.target.trim() : '';
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const enableSearchGrounding = Boolean(req.body?.enableSearchGrounding);
    const analystFocus = typeof req.body?.analystFocus === 'string' ? req.body.analystFocus.trim().slice(0, 320) : '';

    if (!target) {
      res.status(400).json({ error: 'Select a valid Nifty 500 stock ticker or NSE sector.' });
      return;
    }

    const rawPdfs = Array.isArray(req.body?.pdfs) ? req.body.pdfs : [];
    const pdfs: UploadedPdfAttachment[] = [];
    for (const item of rawPdfs.slice(0, 3)) {
      if (!item || typeof item.base64Data !== 'string' || item.base64Data.length < 16) continue;
      const sizeBytes = Number(item.sizeBytes) || Math.round((item.base64Data.length * 3) / 4);
      if (sizeBytes > 10 * 1024 * 1024) {
        res.status(400).json({ error: `PDF "${item.name}" exceeds the 10 MB upload limit.` });
        return;
      }
      const category =
        item.category === 'Annual Report' || item.category === 'Credit Rating Note'
          ? item.category
          : 'Concall Transcript';
      pdfs.push({
        name: String(item.name || 'institutional_doc.pdf').slice(0, 120),
        category,
        sizeBytes,
        base64Data: item.base64Data,
      });
    }

    const cacheKey = buildReportCacheKey(reportType, target, reportStyle);
    const cachedExisting = cachedInstitutionalReports.get(cacheKey);
    const cacheMatchesGrounding =
      cachedExisting &&
      (!enableSearchGrounding || cachedExisting.modelUsed.includes('Google Search'));
    if (!forceRefresh && pdfs.length === 0 && cacheMatchesGrounding) {
      res.status(200).json({
        cacheHit: true,
        report: cachedExisting,
      });
      return;
    }

    const ai = getLazyGenAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini API key is not configured in Settings > Secrets on the server. Desk Quant Baseline remains active below.',
        fallbackActive: true,
      });
      return;
    }

    try {
      const report = await generateInstitutionalReportWithGemini(ai, dataset, {
        reportType,
        target,
        reportStyle,
        forceRefresh,
        enableSearchGrounding,
        analystFocus,
        pdfs,
        savedSotpModel:
          reportType === 'stock'
            ? cachedSotpModels.get(target.trim().toUpperCase()) ?? null
            : null,
      });
      cachedInstitutionalReports.set(report.cacheKey, report);
      res.status(200).json({
        cacheHit: false,
        report,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to generate institutional report.';
      let statusCode = 502;
      let cleanMsg = rawMsg;
      const rateLimitSuffix = enableSearchGrounding
        ? 'Live Google Search Grounding can trigger Paid-Tier 429 limits — try switching it OFF for Free Tier synthesis. Desk Quant Baseline remains active below.'
        : 'All 3 exponential backoff retries (2s, 4s, 8s) across gemini-3.8-flash and gemini-2.5-flash hit rate limits. Desk Quant Baseline remains active below.';
      try {
        const parsed = JSON.parse(rawMsg) as { error?: { code?: number; status?: string; message?: string } };
        if (parsed?.error?.code === 429 || parsed?.error?.status === 'RESOURCE_EXHAUSTED') {
          statusCode = 429;
          cleanMsg = `Gemini API quota/rate limit reached (HTTP 429). ${rateLimitSuffix}`;
        } else if (parsed?.error?.message) {
          cleanMsg = `Gemini API error: ${parsed.error.message} Desk Quant Baseline remains active below.`;
        }
      } catch {
        if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
          statusCode = 429;
          cleanMsg = `Gemini API quota/rate limit reached (HTTP 429). ${rateLimitSuffix}`;
        } else {
          cleanMsg = `${rawMsg} Desk Quant Baseline remains active below.`;
        }
      }
      res.status(statusCode).json({ error: cleanMsg, fallbackActive: true });
    }
  });

  // -------------------------------------------------------------------------
  // Phase 13: Strictly Owner-Only Social Content Studio & Operations Endpoints
  // Guarded by requireOwner (verified Firebase ID token matching OWNER_EMAIL or x-api-key)
  // -------------------------------------------------------------------------
  app.get('/api/social/presets', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    res.status(200).json({
      ownerEmail: req.ownerIdentity?.email,
      styles: SOCIAL_STYLES,
      presets: dataset.brandPresets,
    });
  });

  app.put('/api/social/presets/:presetId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const presetId = String(req.params.presetId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(presetId)) {
      res.status(400).json({ error: 'Invalid brand preset ID.' });
      return;
    }

    const body = req.body ?? {};
    const existing = dataset.brandPresets.find((p) => p.id === presetId);
    const rawLogo = typeof body.logoDataUrl === 'string' ? body.logoDataUrl : existing?.logoDataUrl ?? '';
    const sanitizedLogo = sanitizeLogoDataUrl(rawLogo);
    if (!sanitizedLogo.ok) {
      res.status(400).json({ error: sanitizedLogo.error });
      return;
    }

    const updated: BrandPreset = {
      id: presetId,
      brandName: String(body.brandName ?? existing?.brandName ?? 'Custom Brand').trim().slice(0, 120),
      tagline: String(body.tagline ?? existing?.tagline ?? '').trim().slice(0, 200),
      channelType:
        body.channelType === 'EDUCATIONAL_SERIES' ? 'EDUCATIONAL_SERIES' : 'INSTITUTIONAL_RESEARCH',
      authorName: String(body.authorName ?? existing?.authorName ?? 'Haroon Kotadiya').trim().slice(0, 120),
      authorCredentials: String(
        body.authorCredentials ?? existing?.authorCredentials ?? 'Equity research | Unlearning Technicals'
      )
        .trim()
        .slice(0, 200),
      handle: String(body.handle ?? existing?.handle ?? '@indusequitydesk').trim().slice(0, 80),
      monogram: String(body.monogram ?? existing?.monogram ?? 'IE').trim().slice(0, 4).toUpperCase(),
      logoDataUrl: sanitizedLogo.dataUrl || undefined,
      colors: {
        primary: String(body.colors?.primary ?? existing?.colors.primary ?? '#070B14').slice(0, 16),
        secondary: String(body.colors?.secondary ?? existing?.colors.secondary ?? '#10B981').slice(0, 16),
        accent: String(body.colors?.accent ?? existing?.colors.accent ?? '#F59E0B').slice(0, 16),
        text: String(body.colors?.text ?? existing?.colors.text ?? '#F8FAFC').slice(0, 16),
      },
      sebiDisclaimerFooter: String(
        body.sebiDisclaimerFooter ?? existing?.sebiDisclaimerFooter ?? ''
      )
        .trim()
        .slice(0, 1200),
      updatedAtIso: new Date().toISOString(),
    };

    const idx = dataset.brandPresets.findIndex((p) => p.id === presetId);
    if (idx >= 0) {
      dataset.brandPresets[idx] = updated;
    } else {
      dataset.brandPresets.push(updated);
    }

    res.status(200).json({ ok: true, preset: updated, presets: dataset.brandPresets });
  });

  app.get('/api/social/posts', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const brandPresetId = typeof req.query.brandPresetId === 'string' ? req.query.brandPresetId.trim() : '';
    const posts = brandPresetId
      ? dataset.generatedPosts.filter((p) => p.brandPresetId === brandPresetId)
      : dataset.generatedPosts;
    res.status(200).json({
      ownerEmail: req.ownerIdentity?.email,
      total: posts.length,
      posts,
    });
  });

  app.post('/api/social/generate', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
    const ticker = typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase() : undefined;
    const customAngle = typeof req.body?.customAngle === 'string' ? req.body.customAngle.trim().slice(0, 500) : undefined;
    const brandPresetId =
      typeof req.body?.brandPresetId === 'string' && req.body.brandPresetId.trim()
        ? req.body.brandPresetId.trim()
        : dataset.brandPresets[0]?.id ?? 'indus_equity_desk';

    const rawStyle = String(req.body?.styleId || 'institutional_research_note') as SocialPostStyleId;
    const validStyle = SOCIAL_STYLES.some((s) => s.id === rawStyle)
      ? rawStyle
      : 'institutional_research_note';

    if (!topic && !ticker) {
      res.status(400).json({ error: 'Provide a topic or select a Nifty 500 stock ticker.' });
      return;
    }

    const effectiveTopic = topic || `${ticker} Institutional Thesis & Positioning`;
    const ai = getLazyGenAiClient();

    try {
      const result = await generateSocialContentWithGemini(
        ai,
        {
          brandPresetId,
          styleId: validStyle,
          topic: effectiveTopic.slice(0, 240),
          ticker,
          customAngle,
          brandPreset: req.body?.brandPreset as BrandPreset | undefined,
        },
        dataset.brandPresets,
        dataset.stocks
      );

      dataset.generatedPosts = [result.post, ...dataset.generatedPosts].slice(0, 60);
      res.status(200).json({
        post: result.post,
        fallbackUsed: result.fallbackUsed,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to generate social content package.',
      });
    }
  });

  app.put('/api/social/posts/:postId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const postId = String(req.params.postId || '').trim();
    const existingIdx = dataset.generatedPosts.findIndex((p) => p.id === postId);
    if (existingIdx < 0) {
      res.status(404).json({ error: 'Generated post not found.' });
      return;
    }

    const current = dataset.generatedPosts[existingIdx];
    const body = req.body ?? {};
    const nextFeedBody =
      typeof body.feedPostBody === 'string' ? body.feedPostBody.slice(0, 12000) : current.feedPostBody;
    const nextArticleBody =
      typeof body.article?.markdownBody === 'string'
        ? body.article.markdownBody.slice(0, 80000)
        : current.article.markdownBody;
    const nextSeoHeadline =
      typeof body.article?.seoHeadline === 'string'
        ? body.article.seoHeadline.trim().slice(0, 100)
        : current.article.seoHeadline;
    const nextWordCount = countArticleWords(nextArticleBody);

    const updated: GeneratedSocialPost = {
      ...current,
      selectedHookIndex:
        typeof body.selectedHookIndex === 'number' && body.selectedHookIndex >= 0 && body.selectedHookIndex <= 2
          ? body.selectedHookIndex
          : current.selectedHookIndex,
      feedPostBody: nextFeedBody,
      feedPostCharCount: nextFeedBody.length,
      pollPrompt: body.pollPrompt ? body.pollPrompt : current.pollPrompt,
      article: {
        ...current.article,
        seoHeadline: nextSeoHeadline,
        seoHeadlineChars: nextSeoHeadline.length,
        markdownBody: nextArticleBody,
        wordCount: nextWordCount,
        readingTimeMin: Math.max(5, Math.round(nextWordCount / 220)),
      },
      updatedAtIso: new Date().toISOString(),
    };

    dataset.generatedPosts[existingIdx] = updated;
    res.status(200).json({ ok: true, post: updated });
  });

  app.delete('/api/social/posts/:postId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const postId = String(req.params.postId || '').trim();
    const before = dataset.generatedPosts.length;
    dataset.generatedPosts = dataset.generatedPosts.filter((p) => p.id !== postId);
    if (dataset.generatedPosts.length === before) {
      res.status(404).json({ error: 'Generated post not found.' });
      return;
    }
    res.status(200).json({ ok: true, deletedId: postId });
  });

  // -------------------------------------------------------------------------
  // Phase 14 & 15: Owner-Only Direct PDF Template Vault, Scheduled Carousels & Editorial Autopilot
  // Strictly guarded by requireOwner (verified Firebase owner ID token or valid x-api-key)
  // -------------------------------------------------------------------------
  const VALID_DAYS: PublishingDay[] = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ];

  app.get('/api/templates', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    res.status(200).json({
      ok: true,
      ownerEmail: req.ownerIdentity?.email,
      schedule: WEEKLY_EDITORIAL_SCHEDULE,
      templates: dataset.customPdfTemplates,
    });
  });

  app.post('/api/templates', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const body = req.body ?? {};
    const rawPages = Array.isArray(body.pages) ? body.pages : [];
    if (rawPages.length === 0 || rawPages.length > 24) {
      res.status(400).json({ error: 'Provide between 1 and 24 scanned PDF pages.' });
      return;
    }

    const dayOfWeek: PublishingDay = VALID_DAYS.includes(body.dayOfWeek)
      ? (body.dayOfWeek as PublishingDay)
      : 'Monday';
    const badge = String(body.badge ?? 'CUSTOM').trim().toUpperCase().slice(0, 12) || 'CUSTOM';
    const nowIso = new Date().toISOString();
    const id =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(body.id)
        ? body.id
        : `tpl_${badge.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}`;

    const sanitizedPages = rawPages.slice(0, 24).map((p: Record<string, unknown>, idx: number) => ({
      pageIndex: idx,
      width: Math.max(100, Math.min(2000, Number(p.width) || 540)),
      height: Math.max(100, Math.min(2000, Number(p.height) || 675)),
      pagePdfBase64:
        typeof p.pagePdfBase64 === 'string' && p.pagePdfBase64.length <= 750_000
          ? p.pagePdfBase64
          : '',
      bgHintHex: typeof p.bgHintHex === 'string' ? p.bgHintHex.slice(0, 16) : undefined,
      slideTitle: typeof p.slideTitle === 'string' ? p.slideTitle.slice(0, 120) : `Slide ${idx + 1}`,
      slots: Array.isArray(p.slots) ? p.slots.slice(0, 40) : [],
    }));

    const nextTemplate: CustomPdfTemplate = hydrateTemplatePageCount({
      id,
      name: String(body.name ?? `${badge} Master Template`).trim().slice(0, 140),
      fileName: String(body.fileName ?? `${badge.toLowerCase()}_template.pdf`).trim().slice(0, 140),
      badge,
      dayOfWeek,
      seriesTitle: String(body.seriesTitle ?? 'Custom Series').trim().slice(0, 120),
      brandPresetId: String(body.brandPresetId ?? 'indus_equity_desk').trim().slice(0, 64),
      pageCount: sanitizedPages.length,
      pageWidth: sanitizedPages[0]?.width ?? 540,
      pageHeight: sanitizedPages[0]?.height ?? 675,
      totalSlots: 0,
      pages: sanitizedPages,
      isSeedTemplate: false,
      createdAtIso: typeof body.createdAtIso === 'string' ? body.createdAtIso : nowIso,
      updatedAtIso: nowIso,
    });

    const idx = dataset.customPdfTemplates.findIndex((t) => t.id === id);
    if (idx >= 0) {
      dataset.customPdfTemplates[idx] = nextTemplate;
    } else {
      dataset.customPdfTemplates = [nextTemplate, ...dataset.customPdfTemplates].slice(0, 30);
    }

    res.status(201).json({ ok: true, template: nextTemplate, templates: dataset.customPdfTemplates });
  });

  app.put('/api/templates/:templateId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const templateId = String(req.params.templateId || '').trim();
    const existingIdx = dataset.customPdfTemplates.findIndex((t) => t.id === templateId);
    if (existingIdx < 0) {
      res.status(404).json({ error: 'PDF template not found.' });
      return;
    }

    const current = dataset.customPdfTemplates[existingIdx];
    const body = req.body ?? {};
    const dayOfWeek: PublishingDay = VALID_DAYS.includes(body.dayOfWeek)
      ? (body.dayOfWeek as PublishingDay)
      : current.dayOfWeek;

    const updated: CustomPdfTemplate = hydrateTemplatePageCount({
      ...current,
      name:
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 140)
          : current.name,
      badge:
        typeof body.badge === 'string' && body.badge.trim()
          ? body.badge.trim().toUpperCase().slice(0, 12)
          : current.badge,
      dayOfWeek,
      seriesTitle:
        typeof body.seriesTitle === 'string' && body.seriesTitle.trim()
          ? body.seriesTitle.trim().slice(0, 120)
          : current.seriesTitle,
      brandPresetId:
        typeof body.brandPresetId === 'string' && body.brandPresetId.trim()
          ? body.brandPresetId.trim().slice(0, 64)
          : current.brandPresetId,
      pages: Array.isArray(body.pages) ? body.pages.slice(0, 24) : current.pages,
      updatedAtIso: new Date().toISOString(),
    });

    dataset.customPdfTemplates[existingIdx] = updated;
    res.status(200).json({ ok: true, template: updated });
  });

  app.delete('/api/templates/:templateId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const templateId = String(req.params.templateId || '').trim();
    const before = dataset.customPdfTemplates.length;
    dataset.customPdfTemplates = dataset.customPdfTemplates.filter((t) => t.id !== templateId);
    if (dataset.customPdfTemplates.length === before) {
      res.status(404).json({ error: 'PDF template not found.' });
      return;
    }
    res.status(200).json({ ok: true, deletedId: templateId });
  });

  app.get('/api/carousels', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    res.status(200).json({
      ok: true,
      ownerEmail: req.ownerIdentity?.email,
      queue: dataset.autopilotQueue,
      carousels: dataset.scheduledCarousels,
    });
  });

  app.put('/api/carousels/queue', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const rawQueue = Array.isArray(req.body?.queue) ? req.body.queue : [];
    if (rawQueue.length === 0) {
      res.status(400).json({ error: 'Provide a valid Monday-Saturday queue override array.' });
      return;
    }

    const sanitized: AutopilotQueueOverride[] = VALID_DAYS.map((day) => {
      const incomingItem = rawQueue.find((q: Record<string, unknown>) => q?.dayOfWeek === day);
      const existing = dataset.autopilotQueue.find((q) => q.dayOfWeek === day);
      return {
        dayOfWeek: day,
        ticker:
          typeof incomingItem?.ticker === 'string'
            ? incomingItem.ticker.trim().toUpperCase().slice(0, 24) || undefined
            : existing?.ticker,
        topic: String(incomingItem?.topic ?? existing?.topic ?? '').trim().slice(0, 240),
        customAngle:
          typeof incomingItem?.customAngle === 'string'
            ? incomingItem.customAngle.trim().slice(0, 320)
            : existing?.customAngle,
        styleId: SOCIAL_STYLES.some((s) => s.id === incomingItem?.styleId)
          ? (incomingItem.styleId as SocialPostStyleId)
          : existing?.styleId ?? 'institutional_research_note',
        brandPresetId:
          typeof incomingItem?.brandPresetId === 'string' && incomingItem.brandPresetId.trim()
            ? incomingItem.brandPresetId.trim().slice(0, 64)
            : existing?.brandPresetId ?? 'indus_equity_desk',
      };
    });

    dataset.autopilotQueue = sanitized;
    res.status(200).json({ ok: true, queue: dataset.autopilotQueue });
  });

  app.put('/api/carousels/:carouselId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const carouselId = String(req.params.carouselId || '').trim();
    const idx = dataset.scheduledCarousels.findIndex((c) => c.id === carouselId);
    if (idx < 0) {
      res.status(404).json({ error: 'Scheduled carousel not found.' });
      return;
    }

    const current = dataset.scheduledCarousels[idx];
    const body = req.body ?? {};
    const nextFilled: Record<string, string> =
      body.filledSlots && typeof body.filledSlots === 'object'
        ? Object.fromEntries(
            Object.entries(body.filledSlots as Record<string, unknown>)
              .slice(0, 120)
              .map(([k, v]) => [String(k).slice(0, 64), String(v ?? '').slice(0, 500)])
          )
        : current.filledSlots;

    const updated = {
      ...current,
      filledSlots: nextFilled,
      status:
        body.status === 'EXPORTED' || body.status === 'READY' || body.status === 'SCHEDULED'
          ? body.status
          : current.status,
      updatedAtIso: new Date().toISOString(),
    };
    dataset.scheduledCarousels[idx] = updated;
    res.status(200).json({ ok: true, carousel: updated });
  });

  app.post(
    '/api/carousels/:carouselId/export-pdf',
    requireOwner,
    async (req: OwnerAuthenticatedRequest, res) => {
      const dataset = getOrCreateDataset();
      const carouselId = String(req.params.carouselId || '').trim();
      const deck = dataset.scheduledCarousels.find((c) => c.id === carouselId);
      if (!deck) {
        res.status(404).json({ error: 'Scheduled carousel not found.' });
        return;
      }

      const template =
        dataset.customPdfTemplates.find((t) => t.id === deck.templateId) ??
        dataset.customPdfTemplates.find((t) => t.dayOfWeek === deck.dayOfWeek);
      if (!template) {
        res.status(404).json({ error: 'Bound PDF template not found for this carousel.' });
        return;
      }

      try {
        const filledValues =
          req.body?.filledSlots && typeof req.body.filledSlots === 'object'
            ? (req.body.filledSlots as Record<string, string>)
            : deck.filledSlots;
        let originalPdfBytes: Uint8Array | undefined;
        const assetUrl = getTemplateMasterAssetUrl(template);
        if (assetUrl) {
          const cleanRel = assetUrl.replace(/^\/+/, '');
          const candidatePaths = [
            path.resolve(__dirname, 'public', cleanRel),
            path.resolve(__dirname, 'dist', cleanRel),
          ];
          for (const candidate of candidatePaths) {
            if (fs.existsSync(candidate)) {
              originalPdfBytes = new Uint8Array(fs.readFileSync(candidate));
              break;
            }
          }
        }
        const stock = deck.ticker
          ? dataset.stocks.find((s) => s.ticker.toUpperCase() === deck.ticker?.toUpperCase())
          : undefined;
        const pdfBytes = await exportFilledCarouselPdf({
          template,
          filledValues,
          originalPdfBytes,
          stock,
          topic: deck.topic,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${deck.badge.toLowerCase()}_${deck.dayOfWeek.toLowerCase()}_filled.pdf"`
        );
        res.status(200).send(Buffer.from(pdfBytes));
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to export filled multi-page PDF.',
        });
      }
    }
  );

  app.post(
    '/api/run-editorial-autopilot',
    requireOwner,
    async (req: OwnerAuthenticatedRequest, res) => {
      const dataset = getOrCreateDataset();
      const mode = req.body?.mode === 'week' ? 'week' : req.body?.mode === 'day' ? 'day' : 'today';
      const ai = getLazyGenAiClient();

      try {
        if (mode === 'week') {
          const queueOverrides = Array.isArray(req.body?.queueOverrides)
            ? (req.body.queueOverrides as AutopilotQueueOverride[])
            : dataset.autopilotQueue;
          if (Array.isArray(req.body?.queueOverrides) && req.body.queueOverrides.length > 0) {
            dataset.autopilotQueue = queueOverrides;
          }

          const batch = await runFullWeekEditorialAutopilot(ai, dataset, queueOverrides);
          dataset.scheduledCarousels = batch.decks;
          const newPosts = batch.decks.map((d) => d.companionPost);
          const existingIds = new Set(newPosts.map((p) => p.id));
          dataset.generatedPosts = [
            ...newPosts,
            ...dataset.generatedPosts.filter((p) => !existingIds.has(p.id)),
          ].slice(0, 60);

          res.status(200).json({
            ok: true,
            mode: 'week',
            decks: batch.decks,
            generatedPosts: newPosts,
            latencyMs: batch.latencyMs,
            fallbackUsed: batch.fallbackUsed,
          });
          return;
        }

        const requestedDay: PublishingDay = VALID_DAYS.includes(req.body?.dayOfWeek)
          ? (req.body.dayOfWeek as PublishingDay)
          : getTodayPublishingDay();

        const template =
          (typeof req.body?.templateId === 'string'
            ? dataset.customPdfTemplates.find((t) => t.id === req.body.templateId)
            : undefined) ??
          dataset.customPdfTemplates.find((t) => t.dayOfWeek === requestedDay) ??
          dataset.customPdfTemplates[0];

        if (!template) {
          res.status(400).json({ error: 'No PDF template is bound to the selected publishing day.' });
          return;
        }

        const override: Partial<AutopilotQueueOverride> | undefined =
          req.body?.override && typeof req.body.override === 'object'
            ? {
                dayOfWeek: requestedDay,
                ticker:
                  typeof req.body.override.ticker === 'string'
                    ? req.body.override.ticker.trim().toUpperCase() || undefined
                    : undefined,
                topic:
                  typeof req.body.override.topic === 'string'
                    ? req.body.override.topic.trim().slice(0, 240)
                    : undefined,
                customAngle:
                  typeof req.body.override.customAngle === 'string'
                    ? req.body.override.customAngle.trim().slice(0, 320)
                    : undefined,
                styleId: SOCIAL_STYLES.some((s) => s.id === req.body.override.styleId)
                  ? (req.body.override.styleId as SocialPostStyleId)
                  : undefined,
                brandPresetId:
                  typeof req.body.override.brandPresetId === 'string'
                    ? req.body.override.brandPresetId.trim().slice(0, 64)
                    : undefined,
              }
            : undefined;

        const result = await runEditorialAutopilotForDay(ai, dataset, {
          dayOfWeek: requestedDay,
          template,
          override,
        });

        const existingDeckIdx = dataset.scheduledCarousels.findIndex(
          (c) => c.dayOfWeek === requestedDay
        );
        if (existingDeckIdx >= 0) {
          dataset.scheduledCarousels[existingDeckIdx] = result.deck;
        } else {
          dataset.scheduledCarousels.push(result.deck);
        }

        dataset.generatedPosts = [
          result.deck.companionPost,
          ...dataset.generatedPosts.filter((p) => p.id !== result.deck.companionPost.id),
        ].slice(0, 60);

        res.status(200).json({
          ok: true,
          mode,
          dayOfWeek: requestedDay,
          deck: result.deck,
          decks: dataset.scheduledCarousels,
          generatedPost: result.deck.companionPost,
          latencyMs: result.latencyMs,
          fallbackUsed: result.fallbackUsed,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Editorial Autopilot execution failed.',
        });
      }
    }
  );

  // =========================================================================
  // PHASE 16: OWNER-ONLY 9:16 VIDEO & AI VOICEOVER STUDIO + COLD ARCHIVE VAULT
  // =========================================================================

  app.get('/api/video/voices', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ voices: VOICE_CATALOG });
  });

  app.post('/api/video/script', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const dataset = getOrCreateDataset();
    const deckId = typeof req.body?.deckId === 'string' ? req.body.deckId.trim() : '';
    const deck =
      (req.body?.deck && typeof req.body.deck === 'object' && req.body.deck.id
        ? req.body.deck
        : dataset.scheduledCarousels.find((c) => c.id === deckId)) ??
      dataset.scheduledCarousels[0];

    if (!deck) {
      res.status(404).json({ error: 'Scheduled carousel deck not found.' });
      return;
    }

    const templateId =
      typeof req.body?.templateId === 'string' ? req.body.templateId.trim() : deck.templateId;
    const template =
      dataset.customPdfTemplates.find((t) => t.id === templateId) ??
      dataset.customPdfTemplates.find((t) => t.dayOfWeek === deck.dayOfWeek) ??
      dataset.customPdfTemplates[0];

    if (!template) {
      res.status(404).json({ error: 'Bound PDF template not found for this carousel.' });
      return;
    }

    const stock = deck.ticker
      ? dataset.stocks.find((s) => s.ticker.toUpperCase() === String(deck.ticker).toUpperCase())
      : undefined;

    try {
      const ai = getLazyGenAiClient();
      const script = await generateVoiceoverScriptWithGemini(ai, deck, template, stock);
      res.status(200).json({ ok: true, script });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to generate voiceover script.',
      });
    }
  });

  app.post('/api/video/tts', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    if (transcript.length < 10) {
      res.status(400).json({ error: 'Provide a voiceover transcript of at least 10 characters.' });
      return;
    }

    const voiceName = isValidVoiceName(req.body?.voiceName) ? req.body.voiceName : 'Kore';
    const ai = getLazyGenAiClient();
    const audioResult = await synthesizeVoiceoverWithGeminiTts(ai, transcript, voiceName);
    res.status(200).json(audioResult);
  });

  // ElevenLabs studio TTS (Chris by default, server-side key only)
  app.get('/api/video/tts/elevenlabs/status', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, configured: isElevenLabsConfigured(), defaultVoice: 'Chris' });
  });

  // Local VoiceStudio cloned-voice TTS (Haroon default, free & local) + ffmpeg status
  app.get('/api/video/tts/voicestudio/status', requireOwner, async (_req: OwnerAuthenticatedRequest, res) => {
    const cfg = loadPublisherConfig();
    const [vs, ffmpeg] = await Promise.all([
      getVoiceStudioStatus(cfg.voiceStudioUrl),
      getFfmpegStatus(),
    ]);
    res.status(200).json({ ok: true, voicestudio: vs, ffmpeg });
  });

  app.post('/api/video/tts/voicestudio', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const cfg = loadPublisherConfig();
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voiceId = typeof req.body?.voiceId === 'string' && req.body.voiceId.trim()
      ? req.body.voiceId.trim()
      : cfg.voiceStudioVoiceId;
    const speed = typeof req.body?.speed === 'number' ? req.body.speed : cfg.voiceStudioSpeed;
    const numStep: 16 | 32 = req.body?.numStep === 32 || cfg.voiceStudioNumStep === 32 ? 32 : 16;
    const result = await synthesizeWithVoiceStudio({
      text,
      baseUrl: cfg.voiceStudioUrl,
      voiceId,
      model: cfg.voiceStudioModel,
      speed,
      numStep,
      responseFormat: 'wav',
    });
    if (!result.ok || !result.audioBuffer) {
      res.status(502).json({ ok: false, error: result.error || 'VoiceStudio synthesis failed.' });
      return;
    }
    res.setHeader('Content-Type', result.mimeType || 'audio/wav');
    res.setHeader('Content-Disposition', 'inline; filename="haroon-voiceover.wav"');
    res.status(200).send(result.audioBuffer);
  });

  // Saved studio MP3/MP4 media streamer (path-traversal protected)
  app.get('/api/studio/media/:filename', (req, res) => {
    const filePath = getStudioMediaPath(String(req.params.filename || ''));
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ ok: false, error: 'Media file not found.' });
      return;
    }
    res.sendFile(filePath);
  });

  app.post('/api/video/tts/elevenlabs', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId.trim() : undefined;
    const result = await synthesizeWithElevenLabs({ text, voiceId });
    if (!result.ok || !result.audioBuffer) {
      res.status(400).json({ ok: false, error: result.error || 'ElevenLabs synthesis failed.' });
      return;
    }
    res.setHeader('Content-Type', result.mimeType || 'audio/mpeg');
    res.setHeader('Content-Disposition', 'inline; filename="vectoredge-voiceover.mp3"');
    res.status(200).send(result.audioBuffer);
  });

  // Admin Studio — Autopilot Catalyst Picker, 5-Platform Queue & Universal Social Publisher
  app.get('/api/studio/reel-presets', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    const themes = (Object.keys(REEL_THEME_CONFIG) as ReelVisualTheme[]).map((id) => ({
      id,
      label: REEL_THEME_CONFIG[id].label,
      accentHex: REEL_THEME_CONFIG[id].accentHex,
    }));
    res.status(200).json({ ok: true, voices: SMART_VOICE_OPTIONS, themes });
  });

  app.get('/api/studio/catalysts', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    try {
      const dataset = getOrCreateDataset();
      res.status(200).json({ ok: true, catalysts: buildLiveCatalystSuggestions(dataset) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to load catalysts.' });
    }
  });

  app.get('/api/studio/queue', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, queue: loadSocialQueue() });
  });

  app.post('/api/studio/queue/generate', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const dataset = getOrCreateDataset();
      const catalysts = buildLiveCatalystSuggestions(dataset);
      const catalystId = typeof req.body?.catalystId === 'string' ? req.body.catalystId : '';
      const catalyst = catalysts.find((c) => c.id === catalystId) ?? catalysts[0];
      if (!catalyst) {
        res.status(400).json({ ok: false, error: 'No catalyst available.' });
        return;
      }
      const cfg = loadPublisherConfig();
      let pack = await generateMultiPlatformPack({
        catalyst,
        brandName: cfg.defaultBrandName || 'VectorEdge',
        disclaimerText: cfg.disclaimerText,
        ai: getLazyGenAiClient(),
      });
      let audioWarning: string | undefined;
      let videoWarning: string | undefined;
      if (cfg.autoSynthesizeReelAudio && req.body?.skipAudio !== true) {
        const mediaRes = await synthesizeAndRenderPackReel({ pack, cfg });
        pack = mediaRes.pack;
        audioWarning = mediaRes.audioError;
        videoWarning = mediaRes.videoError;
      }
      res.status(200).json({
        ok: true,
        pack,
        queue: loadSocialQueue(),
        audioWarning,
        videoWarning,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to generate pack.' });
    }
  });

  app.post('/api/studio/queue/:id/synthesize', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const pack = loadSocialQueue().find((p) => p.id === id);
      if (!pack) {
        res.status(404).json({ ok: false, error: 'Pack not found.' });
        return;
      }
      const cfg = loadPublisherConfig();
      const forceEngine =
        req.body?.engine === 'VOICESTUDIO' || req.body?.engine === 'ELEVENLABS'
          ? req.body.engine
          : undefined;
      const voiceOptionId =
        typeof req.body?.voiceOptionId === 'string' && req.body.voiceOptionId.trim()
          ? req.body.voiceOptionId.trim()
          : undefined;
      const theme =
        typeof req.body?.theme === 'string' && req.body.theme in REEL_THEME_CONFIG
          ? (req.body.theme as ReelVisualTheme)
          : undefined;
      const musicEnabled =
        typeof req.body?.musicEnabled === 'boolean' ? req.body.musicEnabled : undefined;
      const result = await synthesizeAndRenderPackReel({
        pack,
        cfg,
        forceEngine,
        voiceOptionId,
        theme,
        musicEnabled,
        renderVideo: req.body?.renderVideo !== false,
      });
      res.status(result.ok ? 200 : 502).json({
        ok: result.ok,
        pack: result.pack,
        queue: loadSocialQueue(),
        error: result.audioError,
        videoWarning: result.videoError,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Reel synthesis failed.' });
    }
  });

  app.put('/api/studio/queue/:id', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const queue = loadSocialQueue();
    const existing = queue.find((p) => p.id === id);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Pack not found.' });
      return;
    }
    const next: SocialAutopilotPack = {
      ...existing,
      ...(req.body?.status ? { status: req.body.status } : {}),
      ...(req.body?.content ? { content: { ...existing.content, ...req.body.content } } : {}),
      updatedAtIso: new Date().toISOString(),
    };
    const updatedQueue = upsertQueuePack(next);
    res.status(200).json({ ok: true, pack: next, queue: updatedQueue });
  });

  app.delete('/api/studio/queue/:id', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const updatedQueue = deleteQueuePack(String(req.params.id || ''));
    res.status(200).json({ ok: true, queue: updatedQueue });
  });

  app.post('/api/studio/queue/:id/publish', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '');
      const pack = loadSocialQueue().find((p) => p.id === id);
      if (!pack) {
        res.status(404).json({ ok: false, error: 'Pack not found.' });
        return;
      }
      const cfg = loadPublisherConfig();
      const botCfg = telegramBotService.getConfig();
      const updated = await publishSocialPack({
        pack,
        cfg,
        sendTelegramHtml: (chatId, html) => telegramBotService.sendHtmlMessage(chatId, html),
        ownerChatIds: botCfg.ownerChatIds ?? [],
        clientChannelIds: botCfg.clientChannelIds ?? [],
      });
      res.status(200).json({ ok: true, pack: updated, queue: loadSocialQueue() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to publish pack.' });
    }
  });

  app.get('/api/studio/publisher/config', requireOwner, async (_req: OwnerAuthenticatedRequest, res) => {
    const cfg = loadPublisherConfig();
    const botCfg = telegramBotService.getConfig();
    const [vs, ffmpeg] = await Promise.all([
      getVoiceStudioStatus(cfg.voiceStudioUrl),
      getFfmpegStatus(),
    ]);
    res.status(200).json({
      ok: true,
      config: maskPublisherConfig(cfg),
      telegramStatus: {
        tokenConfigured: Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim()),
        ownerGroupCount: (botCfg.ownerChatIds ?? []).length,
        clientChannelCount: (botCfg.clientChannelIds ?? []).length,
      },
      elevenLabsConfigured: isElevenLabsConfigured(),
      voiceStudioStatus: vs,
      ffmpegStatus: ffmpeg,
    });
  });

  app.put('/api/studio/publisher/config', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const saved = savePublisherConfig(req.body ?? {});
    res.status(200).json({ ok: true, config: maskPublisherConfig(saved) });
  });

  app.post('/api/studio/publisher/test-webhook', requireOwner, async (_req: OwnerAuthenticatedRequest, res) => {
    const cfg = loadPublisherConfig();
    if (!cfg.webhookUrl) {
      res.status(400).json({ ok: false, error: 'Save a Webhook URL first.' });
      return;
    }
    const r = await postSignedWebhook({
      url: cfg.webhookUrl,
      secret: cfg.webhookSecret,
      payload: {
        event: 'vectoredge.social_pack.test',
        sentAtIso: new Date().toISOString(),
        brandName: cfg.defaultBrandName || 'VectorEdge',
        message: 'Test ping from VectorEdge Admin Studio.',
      },
    });
    res.status(r.ok ? 200 : 502).json(r);
  });

  app.get('/api/archive/status', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    const store = getOrCreateArchiveVault();
    res.status(200).json(getArchiveVaultStatusSnapshot(store));
  });

  app.post('/api/archive/run-sweep', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const store = getOrCreateArchiveVault();
    const mode = req.body?.mode === 'local' ? 'local' : 'drive';
    const dryRun = Boolean(req.body?.dryRun);
    const clientDriveAccessToken =
      typeof req.headers['x-drive-access-token'] === 'string'
        ? req.headers['x-drive-access-token'].trim()
        : undefined;

    try {
      const result = await executeArchiveSweep(store, {
        mode,
        dryRun,
        clientDriveAccessToken,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Archive sweep failed.',
      });
    }
  });

  app.post('/api/archive/download-bundle', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const store = getOrCreateArchiveVault();
    const manifestId =
      typeof req.body?.manifestId === 'string' ? req.body.manifestId.trim() : undefined;
    try {
      const bundle = buildLocalBackupBundle(store, manifestId);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${bundle.fileName}"`);
      res.setHeader('X-Archive-Sha256', bundle.checksum);
      res.status(200).send(bundle.gzBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate local archive bundle.',
      });
    }
  });

  app.post('/api/archive/restore', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    const store = getOrCreateArchiveVault();
    const manifestId = typeof req.body?.manifestId === 'string' ? req.body.manifestId.trim() : '';
    if (!manifestId) {
      res.status(400).json({ error: 'Provide a valid manifestId to restore.' });
      return;
    }
    const clientDriveAccessToken =
      typeof req.headers['x-drive-access-token'] === 'string'
        ? req.headers['x-drive-access-token'].trim()
        : undefined;

    try {
      const result = await restoreArchiveManifest(store, manifestId, clientDriveAccessToken);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to restore archived bundle.',
      });
    }
  });

  app.delete(
    '/api/archive/restored/:archiveId',
    requireOwner,
    (req: OwnerAuthenticatedRequest, res) => {
      const store = getOrCreateArchiveVault();
      const archiveId = String(req.params.archiveId || '').trim();
      store.restoredArchives = store.restoredArchives.filter((r) => r.id !== archiveId);
      res.status(200).json({ ok: true, status: getArchiveVaultStatusSnapshot(store) });
    }
  );

  app.post(
    '/api/archive/cleanup-expired',
    requireOwner,
    (_req: OwnerAuthenticatedRequest, res) => {
      const store = getOrCreateArchiveVault();
      const cleaned = filterExpiredRestoredArchives(store.restoredArchives);
      store.restoredArchives = cleaned.active;
      res.status(200).json({
        ok: true,
        purgedCount: cleaned.purgedCount,
        status: getArchiveVaultStatusSnapshot(store),
      });
    }
  );

  app.post('/api/baskets/performance', async (req, res) => {
    try {
      const rawConstituents = Array.isArray(req.body?.constituents) ? req.body.constituents : [];
      if (rawConstituents.length === 0 || rawConstituents.length > 30) {
        res.status(400).json({ error: 'Provide between 1 and 30 basket constituents.' });
        return;
      }

      const constituents = rawConstituents
        .map((c: unknown) => {
          const item = (c ?? {}) as Record<string, unknown>;
          return {
            ticker: typeof item.ticker === 'string' ? item.ticker.trim().toUpperCase() : '',
            weightPct:
              typeof item.weightPct === 'number' && Number.isFinite(item.weightPct)
                ? item.weightPct
                : 0,
          };
        })
        .filter((c: { ticker: string; weightPct: number }) => /^[A-Z0-9&-]{1,24}$/.test(c.ticker));

      if (constituents.length === 0) {
        res.status(400).json({ error: 'No valid NSE tickers supplied for basket.' });
        return;
      }

      const allowedHorizons = new Set(['1M', '3M', '6M', '1Y', '3Y']);
      const horizon = allowedHorizons.has(String(req.body?.horizon))
        ? (String(req.body.horizon) as '1M' | '3M' | '6M' | '1Y' | '3Y')
        : '1Y';
      const costMode =
        req.body?.costMode === 'NET_NSE_25BPS' ? 'NET_NSE_25BPS' : 'GROSS';
      const rebalanceMode =
        req.body?.rebalanceMode === 'MONTHLY_REBALANCE'
          ? 'MONTHLY_REBALANCE'
          : 'BUY_AND_HOLD';

      const ds = cachedDataset ?? (await getLiveMarketDataset());
      const result = await computeLiveBasketPerformance({
        constituents,
        horizon,
        costMode,
        rebalanceMode,
        universeStocks: ds.stocks,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to calculate live VGM basket performance vs. Nifty 50.',
      });
    }
  });

  app.post('/api/baskets/compare', async (req, res) => {
    try {
      const rawBaskets = Array.isArray(req.body?.baskets) ? req.body.baskets : [];
      if (rawBaskets.length === 0 || rawBaskets.length > 4) {
        res.status(400).json({ error: 'Provide between 1 and 4 baskets to compare.' });
        return;
      }

      const baskets = rawBaskets
        .map((b: unknown, idx: number) => {
          const item = (b ?? {}) as Record<string, unknown>;
          const rawList = Array.isArray(item.constituents) ? item.constituents : [];
          const constituents = rawList
            .slice(0, 30)
            .map((c: unknown) => {
              const ci = (c ?? {}) as Record<string, unknown>;
              return {
                ticker: typeof ci.ticker === 'string' ? ci.ticker.trim().toUpperCase() : '',
                weightPct:
                  typeof ci.weightPct === 'number' && Number.isFinite(ci.weightPct)
                    ? ci.weightPct
                    : 0,
              };
            })
            .filter((c: { ticker: string; weightPct: number }) =>
              /^[A-Z0-9&-]{1,24}$/.test(c.ticker)
            );
          return {
            id:
              typeof item.id === 'string' && item.id.trim()
                ? item.id.trim().slice(0, 48)
                : `basket_${idx + 1}`,
            name:
              typeof item.name === 'string' && item.name.trim()
                ? item.name.trim().slice(0, 80)
                : `Basket ${idx + 1}`,
            constituents,
          };
        })
        .filter((b: { constituents: unknown[] }) => b.constituents.length > 0);

      if (baskets.length === 0) {
        res.status(400).json({ error: 'Each basket must contain at least one valid NSE ticker.' });
        return;
      }

      const allowedHorizons = new Set(['1M', '3M', '6M', '1Y', '3Y']);
      const horizon = allowedHorizons.has(String(req.body?.horizon))
        ? (String(req.body.horizon) as '1M' | '3M' | '6M' | '1Y' | '3Y')
        : '1Y';
      const costMode =
        req.body?.costMode === 'NET_NSE_25BPS' ? 'NET_NSE_25BPS' : 'GROSS';
      const rebalanceMode =
        req.body?.rebalanceMode === 'MONTHLY_REBALANCE'
          ? 'MONTHLY_REBALANCE'
          : 'BUY_AND_HOLD';

      const ds = cachedDataset ?? (await getLiveMarketDataset());
      const result = await compareLiveVgmBaskets({
        baskets,
        horizon,
        costMode,
        rebalanceMode,
        universeStocks: ds.stocks,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to compare VGM baskets vs. Nifty 50.',
      });
    }
  });

  // ---------------------------------------------------------
  // Industry-Grade Charting OHLCV + TradingView UDF Datafeed
  // ---------------------------------------------------------
  app.get('/api/charts/ohlcv', async (req, res) => {
    try {
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'RELIANCE';
      if (!symbol || symbol.length > 64) {
        res.status(400).json({ error: 'Provide a valid symbol.' });
        return;
      }
      const allowedIntervals = new Set([
        '1m',
        '3m',
        '5m',
        '15m',
        '30m',
        '75m',
        '1h',
        '2h',
        '4h',
        '1d',
        '1w',
        '1M',
      ]);
      const rawInterval = typeof req.query.interval === 'string' ? req.query.interval.trim() : '1d';
      const interval = (allowedIntervals.has(rawInterval) ? rawInterval : '1d') as
        | '1m'
        | '3m'
        | '5m'
        | '15m'
        | '30m'
        | '75m'
        | '1h'
        | '2h'
        | '4h'
        | '1d'
        | '1w'
        | '1M';

      const allowedRanges = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '3y', '5y', '10y', 'max']);
      const rawRange = typeof req.query.range === 'string' ? req.query.range.trim() : '';
      const range = allowedRanges.has(rawRange) ? rawRange : undefined;
      const includeNifty = req.query.includeNifty !== '0';
      const compareSymbol =
        typeof req.query.compare === 'string' && req.query.compare.trim().length <= 32
          ? req.query.compare.trim()
          : undefined;

      const hdrBrokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'] : undefined;
      const hdrApiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'] : undefined;
      const hdrToken = typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'] : undefined;
      const hdrClientId = typeof req.headers['x-broker-client-id'] === 'string' ? req.headers['x-broker-client-id'] : undefined;

      const hdrDataBrokerId =
        typeof req.headers['x-data-broker-id'] === 'string' ? req.headers['x-data-broker-id'] : undefined;
      const hdrDataApiKey =
        typeof req.headers['x-data-broker-key'] === 'string' ? req.headers['x-data-broker-key'] : undefined;
      const hdrDataToken =
        typeof req.headers['x-data-broker-token'] === 'string' ? req.headers['x-data-broker-token'] : undefined;
      const hdrDataClientId =
        typeof req.headers['x-data-broker-client-id'] === 'string'
          ? req.headers['x-data-broker-client-id']
          : undefined;

      const activeFyersCfg = fyersWebSocketManager.getActiveConfig();
      const useActiveFyersFallback =
        (!hdrToken && (!hdrBrokerId || hdrBrokerId === 'FYERS')) &&
        activeFyersCfg?.brokerId === 'FYERS' &&
        Boolean(activeFyersCfg.accessToken);

      const activeFyersSecondary =
        !hdrDataToken && activeFyersCfg?.brokerId === 'FYERS' && Boolean(activeFyersCfg.accessToken)
          ? {
              dataBrokerId: activeFyersCfg.brokerId,
              dataApiKey: activeFyersCfg.apiKey,
              dataAccessToken: activeFyersCfg.accessToken,
              dataClientId: activeFyersCfg.clientId,
            }
          : {
              dataBrokerId: hdrDataBrokerId,
              dataApiKey: hdrDataApiKey,
              dataAccessToken: hdrDataToken,
              dataClientId: hdrDataClientId,
            };

      const brokerMeta = useActiveFyersFallback
        ? {
            brokerId: activeFyersCfg!.brokerId,
            apiKey: activeFyersCfg!.apiKey,
            accessToken: activeFyersCfg!.accessToken,
            clientId: activeFyersCfg!.clientId,
          }
        : {
            brokerId: hdrBrokerId,
            apiKey: hdrApiKey,
            accessToken: hdrToken,
            clientId: hdrClientId,
            ...activeFyersSecondary,
          };

      const data = await getChartOhlcvDataset({
        symbol,
        interval,
        range,
        includeNifty,
        compareSymbol,
        brokerMeta,
      });
      res.status(200).json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch OHLCV chart data.',
      });
    }
  });

  app.get('/api/charts/index-quotes', async (_req, res) => {
    try {
      const quotes = await getIndexQuotesSnapshot();
      res.status(200).json({ quotes, updatedAtIso: new Date().toISOString() });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch NSE index quotes.',
      });
    }
  });

  app.post('/api/charts/technical-scan', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const tickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 260);
      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty tickers array.' });
        return;
      }
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const validTfs = new Set(['5m', '15m', '1h', '4h', '1D', '1W', '1M']);
      const rawTfs = Array.isArray(req.body?.timeframes) ? req.body.timeframes : ['1D'];
      const timeframes = Array.from(
        new Set(
          rawTfs.filter((tf: unknown): tf is string => typeof tf === 'string' && validTfs.has(tf))
        )
      ) as Array<'5m' | '15m' | '1h' | '4h' | '1D' | '1W' | '1M'>;
      const data = await runTechnicalScanBatch(
        tickers,
        forceRefresh,
        timeframes.length > 0 ? timeframes : ['1D']
      );
      res.status(200).json({
        ...data,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to compute technical indicator scan.',
      });
    }
  });

  app.get('/api/charts/altron-mtf', async (req, res) => {
    try {
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'RELIANCE';
      if (!symbol || symbol.length > 32) {
        res.status(400).json({ error: 'Provide a valid symbol.' });
        return;
      }
      const stFactor = req.query.stFactor !== undefined ? Number(req.query.stFactor) : 3.0;
      const stLen = req.query.stLen !== undefined ? Number(req.query.stLen) : 10;
      const autoSector = req.query.autoSector !== 'false';
      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'] : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'] : undefined;
      const accessToken = typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'] : undefined;
      const clientId = typeof req.headers['x-broker-client-id'] === 'string' ? req.headers['x-broker-client-id'] : undefined;

      const dataset = getOrCreateDataset();
      const stockMatch = dataset.stocks.find(
        (s) => s.ticker.toUpperCase() === symbol.toUpperCase()
      );
      const explicitSector =
        typeof req.query.sector === 'string' && req.query.sector.trim()
          ? req.query.sector.trim()
          : stockMatch?.sector ?? undefined;

      const { bundle } = await getAltronMtfBundleWithBars({
        symbol,
        sector: explicitSector,
        autoSector,
        stFactor,
        stLen,
        includeLowerTfs: true,
        brokerMeta: { brokerId, apiKey, accessToken, clientId },
      });
      res.status(200).json(bundle);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to compute Altron MTF bundle.',
      });
    }
  });

  app.post('/api/charts/altron-scan', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const tickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 45);
      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty tickers array.' });
        return;
      }
      const altronParams =
        req.body?.params && typeof req.body.params === 'object' ? req.body.params : undefined;
      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'] : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'] : undefined;
      const accessToken = typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'] : undefined;
      const clientId = typeof req.headers['x-broker-client-id'] === 'string' ? req.headers['x-broker-client-id'] : undefined;

      const dataset = getOrCreateDataset();
      const sectorByTicker: Record<string, string> = {};
      const tickerSet = new Set(tickers);
      for (const s of dataset.stocks) {
        const up = s.ticker.toUpperCase();
        if (tickerSet.has(up) && s.sector) {
          sectorByTicker[up] = s.sector;
        }
      }

      const data = await scanWatchlistWithAltron({
        tickers,
        sectorByTicker,
        altronParams,
        brokerMeta: { brokerId, apiKey, accessToken, clientId },
      });
      res.status(200).json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to run Altron watchlist scan.',
      });
    }
  });

  app.get('/api/charts/gfs-mtf', async (req, res) => {
    try {
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'RELIANCE';
      if (!symbol || symbol.length > 32) {
        res.status(400).json({ error: 'Provide a valid symbol.' });
        return;
      }
      const queryParams: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(req.query)) {
        if (k === 'symbol' || k === 'displayFromTs') continue;
        if (typeof v === 'string') {
          if (v === 'true') queryParams[k] = true;
          else if (v === 'false') queryParams[k] = false;
          else if (!Number.isNaN(Number(v)) && v.trim() !== '') queryParams[k] = Number(v);
        }
      }
      const displayFromTs =
        typeof req.query.displayFromTs === 'string' && Number.isFinite(Number(req.query.displayFromTs))
          ? Number(req.query.displayFromTs)
          : undefined;

      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'] : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'] : undefined;
      const accessToken = typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'] : undefined;
      const clientId = typeof req.headers['x-broker-client-id'] === 'string' ? req.headers['x-broker-client-id'] : undefined;

      const result = await getGfsAnalysisForSymbol({
        symbol,
        gfsParams: queryParams,
        displayFromTs,
        brokerMeta: { brokerId, apiKey, accessToken, clientId },
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to compute GFS RSI MTF analysis.',
      });
    }
  });

  app.post('/api/charts/gfs-scan', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const tickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 220);

      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty tickers array.' });
        return;
      }

      const gfsParams =
        req.body?.params && typeof req.body.params === 'object' ? req.body.params : undefined;
      const brokerId = typeof req.headers['x-broker-id'] === 'string' ? req.headers['x-broker-id'] : undefined;
      const apiKey = typeof req.headers['x-broker-key'] === 'string' ? req.headers['x-broker-key'] : undefined;
      const accessToken = typeof req.headers['x-broker-token'] === 'string' ? req.headers['x-broker-token'] : undefined;
      const clientId = typeof req.headers['x-broker-client-id'] === 'string' ? req.headers['x-broker-client-id'] : undefined;

      const data = await scanWatchlistWithGfs({
        tickers,
        gfsParams,
        brokerMeta: { brokerId, apiKey, accessToken, clientId },
      });
      res.status(200).json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to run GFS RSI watchlist scan.',
      });
    }
  });

  app.post('/api/strategy/altron/backtest', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const sectorByTicker = new Map<string, string>();
      for (const s of dataset.stocks) {
        if (s.sector) sectorByTicker.set(s.ticker.toUpperCase(), s.sector);
      }

      const universe = typeof req.body?.universe === 'string' ? req.body.universe.toUpperCase() : 'CUSTOM';
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      let tickers: string[] = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24);

      if (tickers.length === 0) {
        if (universe === 'FNO') {
          tickers = dataset.stocks
            .filter((s) => isNiftyFnoTicker(s.ticker))
            .slice(0, 45)
            .map((s) => s.ticker.toUpperCase());
        } else if (universe === 'NIFTY500') {
          tickers = dataset.stocks.slice(0, 50).map((s) => s.ticker.toUpperCase());
        }
      }
      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide at least one ticker or choose F&O / Nifty 500 universe.' });
        return;
      }

      const lookbackRaw = typeof req.body?.lookbackRange === 'string' ? req.body.lookbackRange : '59d';
      const lookbackRange = (['1mo', '59d', '90d', '180d'].includes(lookbackRaw)
        ? lookbackRaw
        : '59d') as '1mo' | '59d' | '90d' | '180d';
      const capitalPerTradeInr =
        typeof req.body?.capitalPerTradeInr === 'number' && Number.isFinite(req.body.capitalPerTradeInr)
          ? Math.max(10_000, Math.min(10_000_000, req.body.capitalPerTradeInr))
          : 100_000;
      const segment = req.body?.segment === 'CASH' ? 'CASH' : 'FNO';
      const starTiers = Array.isArray(req.body?.starTiers)
        ? req.body.starTiers.filter((x: unknown): x is 7 | 6 | 5 => x === 7 || x === 6 || x === 5)
        : ([7, 6, 5] as Array<7 | 6 | 5>);
      const altronParams =
        req.body?.altronParams && typeof req.body.altronParams === 'object' ? req.body.altronParams : undefined;

      const brokerConfig = req.body?.brokerConfig && typeof req.body.brokerConfig === 'object' ? req.body.brokerConfig : undefined;
      const brokerId =
        typeof req.headers['x-broker-id'] === 'string'
          ? req.headers['x-broker-id']
          : typeof brokerConfig?.brokerId === 'string'
          ? brokerConfig.brokerId
          : undefined;
      const apiKey =
        typeof req.headers['x-broker-key'] === 'string'
          ? req.headers['x-broker-key']
          : typeof brokerConfig?.apiKey === 'string'
          ? brokerConfig.apiKey
          : undefined;
      const accessToken =
        typeof req.headers['x-broker-token'] === 'string'
          ? req.headers['x-broker-token']
          : typeof brokerConfig?.accessToken === 'string'
          ? brokerConfig.accessToken
          : undefined;
      const clientId =
        typeof req.headers['x-broker-client-id'] === 'string'
          ? req.headers['x-broker-client-id']
          : typeof brokerConfig?.clientId === 'string'
          ? brokerConfig.clientId
          : undefined;

      const stocks = tickers.slice(0, 60).map((t) => ({
        ticker: t,
        sector: sectorByTicker.get(t),
      }));

      const result = await runAltronServerBacktest({
        stocks,
        lookbackRange,
        capitalPerTradeInr,
        segment,
        starTiers: starTiers.length > 0 ? starTiers : [7, 6, 5],
        altronParams,
        brokerMeta: { brokerId, apiKey, accessToken, clientId },
      });

      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to execute Altron multi-star backtest.',
      });
    }
  });

  app.post('/api/watchlists/backfill-5d', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const tickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 260);
      const days = typeof req.body?.days === 'number' ? req.body.days : 5;
      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty tickers array.' });
        return;
      }
      const result = await fetchWatchlist5dBackfill(tickers, days);
      res.status(200).json({
        ...result,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to compute 5-day watchlist backfill.',
      });
    }
  });

  app.post('/api/strategy/backtest/batch', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
      const tickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 150);
      if (tickers.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty tickers array (max 150 per batch).' });
        return;
      }
      const lookbackDays =
        typeof req.body?.lookbackDays === 'number' && Number.isFinite(req.body.lookbackDays)
          ? Math.max(30, Math.min(730, Math.round(req.body.lookbackDays)))
          : 365;
      const capitalPerTradeInr =
        typeof req.body?.capitalPerTradeInr === 'number' &&
        Number.isFinite(req.body.capitalPerTradeInr)
          ? Math.max(10_000, Math.min(10_000_000, req.body.capitalPerTradeInr))
          : 100_000;
      const strategyIds = Array.isArray(req.body?.strategyIds)
        ? req.body.strategyIds.filter((s: unknown): s is string => typeof s === 'string').slice(0, 30)
        : undefined;
      const customStrategies = Array.isArray(req.body?.customStrategies)
        ? req.body.customStrategies.slice(0, 30)
        : undefined;
      const closeOpenTradesAtEnd = Boolean(req.body?.closeOpenTradesAtEnd);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const result = await runStrategyBatchBacktest(dataset, {
        tickers,
        lookbackDays,
        capitalPerTradeInr,
        strategyIds,
        customStrategies,
        closeOpenTradesAtEnd,
        brokerConfig,
      });

      res.status(200).json({
        ...result,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to run strategy batch backtest.',
      });
    }
  });

  app.post('/api/strategy/forward/evaluate', requireAuthenticatedUser, computeRateLimiter, async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const deployments = Array.isArray(req.body?.deployments) ? req.body.deployments.slice(0, 30) : [];
      const openTrades = Array.isArray(req.body?.openTrades) ? req.body.openTrades.slice(0, 150) : [];
      const rawTickers = Array.isArray(req.body?.universeTickers)
        ? req.body.universeTickers
        : dataset.stocks.map((s) => s.ticker);
      const universeTickers = rawTickers
        .filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => t.length > 0 && t.length <= 24)
        .slice(0, 520);
      const dailyAccountPnlPct =
        typeof req.body?.dailyAccountPnlPct === 'number' &&
        Number.isFinite(req.body.dailyAccountPnlPct)
          ? req.body.dailyAccountPnlPct
          : 0;
      const customStrategies = Array.isArray(req.body?.customStrategies)
        ? req.body.customStrategies.slice(0, 30)
        : undefined;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const pendingSignals = Array.isArray(req.body?.pendingSignals)
        ? req.body.pendingSignals.slice(0, 120)
        : undefined;

      const result = await evaluateForwardDeploymentsTick(dataset, {
        deployments,
        openTrades,
        universeTickers,
        dailyAccountPnlPct,
        customStrategies,
        brokerConfig,
        pendingSignals,
      });

      // Live automated order routing when broker executionMode === 'LIVE_EXECUTION'
      if (
        brokerConfig?.executionMode === 'LIVE_EXECUTION' &&
        (brokerConfig.brokerId === 'UPSTOX' || brokerConfig.brokerId === 'FYERS') &&
        brokerConfig.accessToken &&
        result.newlyOpenedTrades.length > 0
      ) {
        for (const tr of result.newlyOpenedTrades) {
          const isIntraday = tr.strategyId.toLowerCase().includes('orb') || tr.strategyId.toLowerCase().includes('intraday');
          await routeAlgoOrder(
            {
              brokerId: brokerConfig.brokerId,
              apiKey: brokerConfig.apiKey,
              accessToken: brokerConfig.accessToken,
            },
            {
              symbol: tr.symbol,
              side: tr.direction === 'SHORT' ? 'SELL' : 'BUY',
              qty: Math.max(1, Math.round(tr.quantity || 1)),
              orderType: 'MARKET',
              productType: isIntraday ? 'INTRADAY' : 'CNC',
              stopLossPrice: tr.stopLossPrice,
              strategyId: tr.strategyId,
              idempotencyKey: `FWD_${tr.tradeId}`,
            },
            {
              estimatedPrice: tr.entryPrice,
              dailyAccountPnlPct,
              openPositionsCount: openTrades.length,
            }
          );
        }
      }

      void telegramBotService.dispatchForwardTick(result, {
        openTradesBefore: openTrades,
        dailyAccountPnlPct,
      });

      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to evaluate forward strategy tick.',
      });
    }
  });

  app.post('/api/strategy/forward/square-off', requireAuthenticatedUser, computeRateLimiter, async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const trade = req.body?.trade;
      if (!trade || typeof trade !== 'object' || !trade.tradeId || !trade.symbol) {
        res.status(400).json({ error: 'Valid trade record required for square-off.' });
        return;
      }
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const customStrategies = Array.isArray(req.body?.customStrategies)
        ? req.body.customStrategies.slice(0, 30)
        : undefined;

      const result = await squareOffForwardTrade(dataset, {
        trade,
        brokerConfig,
        customStrategies,
      });

      if (!result.success) {
        res.status(400).json({
          error: result.error || 'Square-off blocked.',
          fyersBudget: result.fyersBudget,
        });
        return;
      }

      if (result.trade && result.trade.status === 'CLOSED') {
        void telegramBotService.dispatchForwardTick(
          {
            updatedOpenTrades: [result.trade],
            newlyOpenedTrades: [],
            queuedPendingSignals: [],
            skippedEntries: [],
            fyersBudget: result.fyersBudget,
            symbolsEvaluated: 1,
            evaluatedAtIso: new Date().toISOString(),
          },
          { openTradesBefore: [trade], dailyAccountPnlPct: 0 }
        );
      }

      res.status(200).json({
        trade: result.trade,
        fyersBudget: result.fyersBudget,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to execute manual square-off.',
      });
    }
  });

  app.get('/api/broker/fyers/budget', (_req, res) => {
    res.status(200).json(fyersRateLimiter.getSnapshot());
  });

  app.post('/api/momentum/sync-intraday', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : undefined;
      const tickers = rawTickers
        ?.filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => /^[A-Z0-9&-]{1,24}$/.test(t))
        .slice(0, 510);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const result = await syncIntradayMomentumQuotes({
        brokerConfig,
        tickers,
      });

      if (cachedDataset) {
        cachedDataset = {
          ...cachedDataset,
          stocks: result.stocks,
        };
      }

      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Intraday momentum sync failed.',
      });
    }
  });

  app.post('/api/momentum/sync-dwm-rsi', async (req, res) => {
    try {
      const rawTickers = Array.isArray(req.body?.tickers) ? req.body.tickers : undefined;
      const tickers = rawTickers
        ?.filter((t: unknown): t is string => typeof t === 'string')
        .map((t: string) => t.trim().toUpperCase())
        .filter((t: string) => /^[A-Z0-9&-]{1,24}$/.test(t))
        .slice(0, 510);
      const forceRefresh = Boolean(req.body?.forceRefresh);

      const result = await syncDwmRsiQuotes({
        tickers,
        forceRefresh,
      });

      if (cachedDataset) {
        cachedDataset = {
          ...cachedDataset,
          stocks: result.stocks,
        };
      }

      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'DWM RSI sync failed.',
      });
    }
  });

  app.get('/api/sectors/intraday-heatmap', async (_req, res) => {
    try {
      const result = await getSectoralIndicesIntradaySnapshot();
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to fetch intraday sectoral index heatmap.',
      });
    }
  });

  app.post('/api/sectors/intraday-heatmap', async (req, res) => {
    try {
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const result = await getSectoralIndicesIntradaySnapshot({
        brokerConfig,
        forceRefresh,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to fetch intraday sectoral index heatmap.',
      });
    }
  });

  app.post('/api/strategy/evaluate-single', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol =
        typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : 'NIFTY';
      if (!symbol || symbol.length > 32) {
        res.status(400).json({ error: 'Provide a valid symbol.' });
        return;
      }
      const strategyId =
        typeof req.body?.strategyId === 'string' ? req.body.strategyId.trim() : undefined;
      const strategyConfig =
        req.body?.strategyConfig && typeof req.body.strategyConfig === 'object'
          ? req.body.strategyConfig
          : undefined;

      const result = await evaluateSingleStrategyOnSymbol(dataset, {
        symbol,
        strategyId,
        strategyConfig,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to evaluate strategy on symbol.',
      });
    }
  });

  app.get('/api/fno/contracts', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol =
        typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'NIFTY';
      if (!symbol || symbol.length > 64) {
        res.status(400).json({ error: 'Provide a valid symbol.' });
        return;
      }
      const requestedExpiry =
        typeof req.query.expiry === 'string' ? req.query.expiry.trim() : undefined;
      const spotOverride =
        typeof req.query.spot === 'string' && Number(req.query.spot) > 0
          ? Number(req.query.spot)
          : undefined;
      const summary = await buildQuickFnoContractsSummary({
        dataset,
        symbol,
        requestedExpiry,
        spotOverride,
      });
      res.status(200).json(summary);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to resolve F&O contracts.',
      });
    }
  });

  app.post('/api/fno/option-chain', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol =
        typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : 'NIFTY';
      if (!symbol || symbol.length > 64) {
        res.status(400).json({ error: 'Provide a valid underlying symbol.' });
        return;
      }
      const requestedExpiry =
        typeof req.body?.expiry === 'string'
          ? req.body.expiry.trim()
          : typeof req.body?.expiryDate === 'string'
          ? req.body.expiryDate.trim()
          : undefined;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const payload = await fetchLiveOptionChainAndExpiries({
        dataset,
        symbol,
        requestedExpiry,
        brokerConfig,
      });
      res.status(200).json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load F&O option chain.',
      });
    }
  });

  app.post('/api/fno/term-structure', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol =
        typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : 'NIFTY';
      if (!symbol || symbol.length > 64) {
        res.status(400).json({ error: 'Provide a valid underlying symbol.' });
        return;
      }
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const payload = await fetchMultiExpiryTermStructure({
        dataset,
        symbol,
        brokerConfig,
      });
      res.status(200).json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load options term structure.',
      });
    }
  });

  const liveDerivativesOiCache = new Map<string, { expiresAt: number; body: Record<string, unknown> }>();

  app.post('/api/fno/derivatives-live', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol =
        typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : 'NIFTY';
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const oiCacheKey = `${symbol}|${typeof brokerConfig?.brokerId === 'string' ? brokerConfig.brokerId : 'DEFAULT'}`;
      const oiCached = liveDerivativesOiCache.get(oiCacheKey);
      if (oiCached && oiCached.expiresAt > Date.now()) {
        res.status(200).json(oiCached.body);
        return;
      }

      const payload = await fetchLiveOptionChainAndExpiries({
        dataset,
        symbol,
        brokerConfig,
      });

      if (payload.sourceMode !== 'BROKER_LIVE') {
        res.status(200).json({
          ok: false,
          symbol,
          sourceMode: payload.sourceMode,
          message: 'Live broker connection (Fyers/Upstox/TrueData) required for real Open Interest & PCR data. No simulated data is available.',
        });
        return;
      }

      let totalCeOi = 0;
      let totalPeOi = 0;
      let totalCeChgOi = 0;
      let totalPeChgOi = 0;
      for (const r of payload.rows) {
        totalCeOi += r.ce.oi;
        totalPeOi += r.pe.oi;
        totalCeChgOi += r.ce.chgOi;
        totalPeChgOi += r.pe.chgOi;
      }
      const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
      const totalOi = totalCeOi + totalPeOi;
      const totalOiChg = totalCeChgOi + totalPeChgOi;
      const oiChangePct = totalOi > 0 ? Number(((totalOiChg / Math.max(1, totalOi - totalOiChg)) * 100).toFixed(2)) : 0;

      const responseBody = {
        ok: true,
        symbol,
        isLive: true,
        sourceLabel: payload.sourceLabel,
        spotPrice: payload.spotPrice,
        pcr,
        totalCallOi: totalCeOi,
        totalPutOi: totalPeOi,
        oiChangePct,
        maxPain: payload.maxPainStrike,
        expiryDate: payload.selectedExpiry,
        updatedAtIso: payload.updatedAtIso,
      };
      liveDerivativesOiCache.set(oiCacheKey, {
        expiresAt: getMarketAwareExpiryMs(60_000),
        body: responseBody,
      });
      if (liveDerivativesOiCache.size > 1000) {
        const oldest = liveDerivativesOiCache.keys().next().value;
        if (oldest) liveDerivativesOiCache.delete(oldest);
      }

      res.status(200).json(responseBody);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load live derivatives metrics.',
      });
    }
  });

  app.post('/api/fno/place-basket', async (req, res) => {
    try {
      const symbol =
        typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
      const strategyName =
        typeof req.body?.strategyName === 'string'
          ? req.body.strategyName.trim().slice(0, 80)
          : 'Custom Basket';
      const legs = Array.isArray(req.body?.legs) ? req.body.legs.slice(0, 12) : [];
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      if (!symbol || legs.length === 0) {
        res.status(400).json({ success: false, message: 'Provide valid symbol and basket legs.' });
        return;
      }

      const result = await executeFnoBasketOrder({
        symbol,
        strategyName,
        legs,
        brokerConfig,
      });
      res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
      res.status(502).json({
        success: false,
        message: err instanceof Error ? err.message : 'Basket order execution failed.',
      });
    }
  });

  app.get('/api/tv/status', (_req, res) => {
    res.status(200).json({
      tvLibraryAvailable: isOfficialTvLibraryInstalled(),
      udfBaseUrl: '/api/tv',
      expectedBundlePath: 'public/charting_library/charting_library.standalone.js',
    });
  });

  app.get('/api/tv/config', (_req, res) => {
    res.status(200).json(getUdfConfig());
  });

  app.get('/api/tv/time', (_req, res) => {
    res.status(200).send(String(Math.floor(Date.now() / 1000)));
  });

  app.get('/api/tv/symbols', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'RELIANCE';
    const ds = cachedDataset ?? (await getLiveMarketDataset());
    res.status(200).json(getUdfSymbolInfo(symbol, ds.stocks));
  });

  app.get('/api/tv/search', async (req, res) => {
    const query = typeof req.query.query === 'string' ? req.query.query : '';
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
    const ds = cachedDataset ?? (await getLiveMarketDataset());
    res.status(200).json(searchUdfSymbols(query, ds.stocks, limit));
  });

  app.get('/api/tv/history', async (req, res) => {
    try {
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'RELIANCE';
      const resolution = typeof req.query.resolution === 'string' ? req.query.resolution : '1D';
      const fromSec = Number(req.query.from) || Math.floor(Date.now() / 1000) - 86400 * 365;
      const toSec = Number(req.query.to) || Math.floor(Date.now() / 1000);
      const history = await getUdfHistory({ symbol, resolution, fromSec, toSec });
      res.status(200).json(history);
    } catch (err) {
      res.status(200).json({
        s: 'error',
        errmsg: err instanceof Error ? err.message : 'Unable to fetch UDF history.',
      });
    }
  });

  const ohlcvHistoryCache = new Map<
    string,
    { fetchedAt: number; payload: Record<string, unknown> }
  >();

  app.get('/api/market/ohlcv-history', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol ?? 'NIFTY50')
        .trim()
        .toUpperCase()
        .replace(/^NSE:/, '');
      if (!/^[A-Z0-9^.&_-]{1,24}$/.test(rawSym)) {
        res.status(400).json({ ok: false, error: 'Invalid NSE symbol format.' });
        return;
      }

      const rawRange = String(req.query.range ?? '5y').toLowerCase();
      const range = ['1y', '2y', '3y', '5y', '10y'].includes(rawRange) ? rawRange : '5y';
      const rawInterval = String(req.query.interval ?? '1mo').toLowerCase();
      const interval = ['1d', '1wk', '1mo'].includes(rawInterval) ? rawInterval : '1mo';

      const yahooSymbol =
        rawSym === 'NIFTY' || rawSym === 'NIFTY50' || rawSym === 'NIFTY 50' || rawSym === '^NSEI'
          ? '^NSEI'
          : rawSym === 'BANKNIFTY' || rawSym === '^NSEBANK'
          ? '^NSEBANK'
          : rawSym === 'INDIAVIX' || rawSym === '^INDIAVIX'
          ? '^INDIAVIX'
          : rawSym.endsWith('.NS') || rawSym.endsWith('.BO') || rawSym.startsWith('^')
          ? rawSym
          : `${rawSym}.NS`;

      const cacheKey = `${yahooSymbol}|${range}|${interval}`;
      const cached = ohlcvHistoryCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < 30 * 60 * 1000) {
        res.status(200).json(cached.payload);
        return;
      }

      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooSymbol
      )}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&includePrePost=false`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const upstream = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; IndusEquityDesk/1.0)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (!upstream.ok) {
        res.status(502).json({
          ok: false,
          error: `Upstream market feed returned HTTP ${upstream.status} for ${rawSym}.`,
        });
        return;
      }

      const json = (await upstream.json()) as {
        chart?: {
          result?: Array<{
            meta?: { longName?: string; shortName?: string; regularMarketPrice?: number };
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };

      const result = json.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const quote = result?.indicators?.quote?.[0];
      const opens = quote?.open ?? [];
      const highs = quote?.high ?? [];
      const lows = quote?.low ?? [];
      const closes = quote?.close ?? [];
      const volumes = quote?.volume ?? [];

      const bars: Array<{
        date: string;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
      }> = [];

      for (let i = 0; i < timestamps.length; i++) {
        const c = closes[i];
        if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
        const tsMs = timestamps[i] * 1000;
        const date = new Date(tsMs).toISOString().slice(0, 10);
        const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]!) ? opens[i]! : c;
        const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]!) ? highs[i]! : Math.max(o, c);
        const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]!) ? lows[i]! : Math.min(o, c);
        const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]!) ? volumes[i]! : 0;
        bars.push({
          date,
          open: Math.round(o * 100) / 100,
          high: Math.round(h * 100) / 100,
          low: Math.round(l * 100) / 100,
          close: Math.round(c * 100) / 100,
          volume: Math.max(0, Math.round(v)),
        });
      }

      const payload = {
        ok: true,
        symbol: rawSym,
        yahooSymbol,
        companyName: result?.meta?.longName ?? result?.meta?.shortName ?? rawSym,
        range,
        interval,
        barCount: bars.length,
        bars,
        sourceLabel: `Yahoo Finance NSE (${range.toUpperCase()} ${interval})`,
      };

      if (bars.length > 0) {
        ohlcvHistoryCache.set(cacheKey, { fetchedAt: Date.now(), payload });
      }
      res.status(200).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch multi-year NSE history.',
      });
    }
  });

  app.get('/api/tv/marks', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'RELIANCE';
    const fromSec = Number(req.query.from) || 0;
    const toSec = Number(req.query.to) || Math.floor(Date.now() / 1000) + 86400 * 365;
    const ds = cachedDataset ?? (await getLiveMarketDataset());
    res.status(200).json(
      getUdfMarks({
        symbol,
        fromSec,
        toSec,
        deals: ds.deals ?? [],
        disclosures: ds.reg30Disclosures ?? [],
        calendars: ds.calendars ?? [],
      })
    );
  });

  app.post('/api/broker/connect-test', async (req, res) => {
    try {
      const result = await verifyBrokerConnection(req.body || {});
      res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Broker verification failed.',
      });
    }
  });

  // Upstox OAuth 2.0 Authorization URL, Redirect Callback & Token Exchange
  app.post('/api/broker/upstox/auth-url', (req, res) => {
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const redirectUri = typeof req.body?.redirectUri === 'string' ? req.body.redirectUri.trim() : '';
    if (!apiKey || !redirectUri) {
      res.status(400).json({ error: 'Upstox API Key and Redirect URI are required.' });
      return;
    }
    const authUrl =
      `https://api.upstox.com/v2/login/authorization/dialog?response_type=code` +
      `&client_id=${encodeURIComponent(apiKey)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&state=indus_upstox`;
    res.status(200).json({ authUrl });
  });

  app.get('/api/broker/upstox/callback', (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const error = typeof req.query.error === 'string' ? req.query.error : '';
    const payload = JSON.stringify({
      type: 'INDUS_UPSTOX_AUTH_CODE',
      code,
      error,
    });
    res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html>
  <head><title>Upstox Authorization — ${BRAND.name}</title></head>
  <body style="background:#0B111A;color:#E2E8F0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
    <div style="text-align:center;max-width:420px;padding:24px;border:1px solid #1E293B;border-radius:12px;background:#111827;">
      <h2 style="margin:0 0 8px;font-size:16px;">${code ? 'Upstox Authorization Received' : 'Upstox Authorization Failed'}</h2>
      <p style="margin:0;font-size:13px;color:#94A3B8;">${code ? `Completing token exchange with ${BRAND.name}...` : (error || 'Missing authorization code.')}</p>
    </div>
    <script>
      try {
        if (window.opener) {
          window.opener.postMessage(${payload}, window.location.origin);
        }
      } catch (e) {}
      setTimeout(function () { window.close(); }, 600);
    </script>
  </body>
</html>`);
  });

  app.post('/api/broker/upstox/exchange-token', async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const apiSecret = typeof req.body?.apiSecret === 'string' ? req.body.apiSecret.trim() : '';
    const redirectUri = typeof req.body?.redirectUri === 'string' ? req.body.redirectUri.trim() : '';
    if (!code || !apiKey || !apiSecret || !redirectUri) {
      res.status(400).json({
        success: false,
        error: 'Code, Upstox API Key, API Secret, and Redirect URI are required.',
      });
      return;
    }

    try {
      const form = new URLSearchParams({
        code,
        client_id: apiKey,
        client_secret: apiSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });
      const tokenResp = await fetch('https://api.upstox.com/v2/login/authorization/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(8000),
      });
      const tokenJson = (await tokenResp.json().catch(() => null)) as {
        access_token?: string;
        user_name?: string;
        email?: string;
        user_id?: string;
        errors?: Array<{ message?: string }>;
      } | null;

      if (!tokenResp.ok || !tokenJson?.access_token) {
        res.status(400).json({
          success: false,
          error:
            tokenJson?.errors?.[0]?.message ||
            `Upstox token exchange failed (HTTP ${tokenResp.status}).`,
        });
        return;
      }

      res.status(200).json({
        success: true,
        accessToken: tokenJson.access_token,
        clientId: tokenJson.user_id || '',
        message: `Upstox OAuth verified (${tokenJson.user_name || tokenJson.email || 'Active Session'}).`,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Upstox token exchange timed out.',
      });
    }
  });

  // 5paisa Open API (Xstream) RequestToken -> Daily JWT AccessToken exchange
  app.post('/api/broker/5paisa/exchange-token', async (req, res) => {
    const appKey = typeof req.body?.appKey === 'string' ? req.body.appKey.trim().slice(0, 256) : '';
    const encryKey = typeof req.body?.encryKey === 'string' ? req.body.encryKey.trim().slice(0, 256) : '';
    const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim().slice(0, 128) : '';
    const requestToken =
      typeof req.body?.requestToken === 'string' ? req.body.requestToken.trim().slice(0, 2048) : '';
    if (!appKey || !encryKey || !userId || !requestToken) {
      res.status(400).json({
        success: false,
        error: '5paisa App Key, Encryption Key, User ID, and Request Token are required.',
      });
      return;
    }

    const result = await exchangeFivePaisaRequestToken({
      appKey,
      encryKey,
      userId,
      requestToken,
    });
    if (!result.success || !result.accessToken) {
      res.status(400).json({
        success: false,
        error: result.error || '5paisa token exchange failed.',
      });
      return;
    }
    res.status(200).json({
      success: true,
      accessToken: result.accessToken,
      clientCode: result.clientCode || '',
      message: result.clientName
        ? `5paisa session verified (${result.clientName}).`
        : result.clientCode
        ? `5paisa session verified (${result.clientCode}).`
        : '5paisa JWT Access Token generated.',
    });
  });

  // Fyers WebSocket Management & Live Ticks SSE Stream (capped at 95 symbols for Fyers Standard 100-symbol limit)
  const DEFAULT_FYERS_WS_UNIVERSE = buildFyersWsSymbolList({
    universeSymbols: [...NIFTY_50_TICKERS, ...getDynamicFnoTickers()],
    maxCount: 95,
  });
  let lastSeededBrokerToken = '';

  const handleUnifiedWsConfig = (req: express.Request, res: express.Response) => {
    const cfg = req.body?.brokerConfig;
    const prioritySymbols = Array.isArray(req.body?.prioritySymbols)
      ? (req.body.prioritySymbols as string[])
      : [];
    const watchlistSymbols = Array.isArray(req.body?.watchlistSymbols)
      ? (req.body.watchlistSymbols as string[])
      : [];

    const hasPrimaryToken = Boolean(cfg?.accessToken && String(cfg.accessToken).trim());
    const hasDataToken = Boolean(cfg?.dataAccessToken && String(cfg.dataAccessToken).trim());
    if (hasPrimaryToken || hasDataToken) {
      ohlcvWarmupService.registerBrokerMeta(cfg);
    }

    // Resolve credentials independently so FYERS and UPSTOX can run simultaneously
    // (or seamlessly fail over when either primary or dataBrokerId holds a live token).
    const fyersCfg =
      cfg?.brokerId === 'FYERS' && hasPrimaryToken
        ? cfg
        : cfg?.dataBrokerId === 'FYERS' && hasDataToken
          ? {
              brokerId: 'FYERS',
              apiKey: cfg.dataApiKey,
              accessToken: cfg.dataAccessToken,
              clientId: cfg.dataClientId,
            }
          : null;

    const upstoxToken =
      cfg?.brokerId === 'UPSTOX' && hasPrimaryToken
        ? String(cfg.accessToken).trim()
        : cfg?.dataBrokerId === 'UPSTOX' && hasDataToken
          ? String(cfg.dataAccessToken).trim()
          : '';

    const startedBrokers: string[] = [];

    if (fyersCfg) {
      const targetSymbols =
        prioritySymbols.length > 0 || watchlistSymbols.length > 0
          ? buildFyersWsSymbolList({
              prioritySymbols,
              watchlistSymbols,
              universeSymbols: [...NIFTY_50_TICKERS, ...getDynamicFnoTickers()],
              maxCount: 95,
            })
          : DEFAULT_FYERS_WS_UNIVERSE;

      fyersWebSocketManager.setTargetSymbols(targetSymbols);
      fyersWebSocketManager.setConfig(fyersCfg);
      startedBrokers.push('FYERS');

      const tokenKey = String(fyersCfg.accessToken).trim();
      if (tokenKey && tokenKey !== lastSeededBrokerToken) {
        lastSeededBrokerToken = tokenKey;
        void fetchFyersQuotesBatch(fyersCfg, targetSymbols.slice(0, 50), 'NORMAL')
          .then(({ quotes }) => {
            for (const q of quotes.values()) {
              fyersWebSocketManager.seedFromQuoteSample(q);
            }
          })
          .catch(() => {});
      }
    } else if (!hasPrimaryToken && !hasDataToken) {
      lastSeededBrokerToken = '';
      fyersWebSocketManager.disconnect();
    }

    if (upstoxToken) {
      const dataset = getOrCreateDataset();
      const allTickers = Array.from(
        new Set([
          ...prioritySymbols,
          ...watchlistSymbols,
          ...dataset.stocks.map((s) => s.ticker),
          'NIFTY 50',
          'BANK NIFTY',
        ])
      );
      upstoxWebSocketManager.setConfig(upstoxToken, allTickers);
      setLastSeenUpstoxToken(upstoxToken);
      void wsCandleRecorder.syncActiveOptionContracts();
      startedBrokers.push('UPSTOX');
    } else if (!hasPrimaryToken && !hasDataToken) {
      upstoxWebSocketManager.disconnect();
    }

    if (startedBrokers.length > 0) {
      const uStatus = upstoxWebSocketManager.getStatus();
      const fStatus = fyersWebSocketManager.getStatus();
      const primaryStatus = uStatus.connected
        ? uStatus
        : fStatus.connected
          ? { brokerId: 'FYERS' as const, ...fStatus }
          : upstoxToken
            ? uStatus
            : { brokerId: 'FYERS' as const, ...fStatus };
      res.status(200).json({
        ok: true,
        brokerId: primaryStatus.brokerId,
        activeBrokers: startedBrokers,
        status: primaryStatus,
        brokers: { upstox: uStatus, fyers: { brokerId: 'FYERS' as const, ...fStatus } },
        message: `Broker WebSocket configured (${startedBrokers.join(' + ')}).`,
      });
    } else {
      res.status(200).json({ ok: true, message: 'Broker WebSocket disconnected.' });
    }
  };

  app.post('/api/broker/websocket-config', handleUnifiedWsConfig);
  app.post('/api/broker/fyers/websocket-config', handleUnifiedWsConfig);

  app.get('/api/broker/websocket-status', (_req, res) => {
    const uStatus = upstoxWebSocketManager.getStatus();
    const fStatus = fyersWebSocketManager.getStatus();
    // Always surface a genuinely CONNECTED broker first so an expired secondary/primary token never masks a live feed.
    const active = uStatus.connected
      ? uStatus
      : fStatus.connected
        ? { brokerId: 'FYERS' as const, ...fStatus }
        : uStatus.connecting || uStatus.ticksReceived > 0
          ? uStatus
          : fStatus.connecting || fStatus.ticksReceived > 0
            ? { brokerId: 'FYERS' as const, ...fStatus }
            : uStatus.lastError
              ? uStatus
              : { brokerId: 'FYERS' as const, ...fStatus };
    res.status(200).json({
      ok: true,
      anyConnected: Boolean(uStatus.connected || fStatus.connected),
      status: active,
      brokers: {
        upstox: uStatus,
        fyers: { brokerId: 'FYERS' as const, ...fStatus },
      },
    });
  });

  app.post('/api/broker/fyers/websocket-symbols', (req, res) => {
    const prioritySymbols = Array.isArray(req.body?.prioritySymbols)
      ? (req.body.prioritySymbols as string[])
      : [];
    const watchlistSymbols = Array.isArray(req.body?.watchlistSymbols)
      ? (req.body.watchlistSymbols as string[])
      : [];

    const targetSymbols = buildFyersWsSymbolList({
      prioritySymbols,
      watchlistSymbols,
      universeSymbols: [...NIFTY_50_TICKERS, ...getDynamicFnoTickers()],
      maxCount: 95,
    });
    fyersWebSocketManager.setTargetSymbols(targetSymbols);
    res.status(200).json({
      ok: true,
      subscribedCount: targetSymbols.length,
      status: fyersWebSocketManager.getStatus(),
    });
  });

  app.get('/api/broker/fyers/websocket-status', (_req, res) => {
    res.status(200).json({
      ok: true,
      status: fyersWebSocketManager.getStatus(),
    });
  });

  app.post('/api/broker/upstox/portfolio', async (req, res) => {
    const accessToken = String(req.body?.accessToken ?? '').trim();
    if (!accessToken) {
      return res.status(401).json({ ok: false, error: 'Upstox access token is required.' });
    }
    try {
      const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };
      const [holdRes, posRes] = await Promise.all([
        fetch('https://api.upstox.com/v2/portfolio/long-term-holdings', { headers }),
        fetch('https://api.upstox.com/v2/portfolio/short-term-positions', { headers }),
      ]);
      const holdJson = (await holdRes.json()) as { data?: Array<Record<string, unknown>> };
      const posJson = (await posRes.json()) as { data?: Array<Record<string, unknown>> };
      if (!holdRes.ok && !posRes.ok) {
        return res.status(401).json({ ok: false, error: 'Upstox session expired or invalid.' });
      }
      const holdings = (Array.isArray(holdJson.data) ? holdJson.data : []).map((h) => ({
        ticker: String(h.tradingsymbol ?? h.trading_symbol ?? '').replace(/-EQ$/, '').toUpperCase(),
        qty: Number(h.quantity ?? 0),
        avgPrice: Number(h.average_price ?? 0),
        ltp: Number(h.last_price ?? 0),
        pnl: Number(h.pnl ?? 0),
        source: 'HOLDING',
      }));
      const positions = (Array.isArray(posJson.data) ? posJson.data : []).map((p) => ({
        ticker: String(p.tradingsymbol ?? p.trading_symbol ?? '').replace(/-EQ$/, '').toUpperCase(),
        qty: Number(p.quantity ?? 0),
        avgPrice: Number(p.average_price ?? p.buy_price ?? 0),
        ltp: Number(p.last_price ?? 0),
        pnl: Number(p.pnl ?? p.unrealised ?? 0),
        source: 'POSITION',
      }));
      return res.json({ ok: true, broker: 'UPSTOX', items: [...holdings, ...positions].filter((x) => x.ticker && x.qty !== 0) });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch Upstox portfolio.',
      });
    }
  });

  app.post('/api/broker/fyers/portfolio', async (req, res) => {
    const appId = String(req.body?.appId ?? '').trim();
    const accessToken = String(req.body?.accessToken ?? '').trim();
    if (!appId || !accessToken) {
      return res.status(401).json({ ok: false, error: 'Fyers App ID and Access Token are required.' });
    }
    try {
      const headers = { Authorization: `${appId}:${accessToken}` };
      const [holdRes, posRes] = await Promise.all([
        fetch('https://api-t1.fyers.in/api/v3/holdings', { headers }),
        fetch('https://api-t1.fyers.in/api/v3/positions', { headers }),
      ]);
      const holdJson = (await holdRes.json()) as { holdings?: Array<Record<string, unknown>> };
      const posJson = (await posRes.json()) as { netPositions?: Array<Record<string, unknown>> };
      if (!holdRes.ok && !posRes.ok) {
        return res.status(401).json({ ok: false, error: 'Fyers session expired or invalid.' });
      }
      const normalizeSym = (s: string) =>
        s.replace(/^NSE:/, '').replace(/-EQ$/, '').toUpperCase();
      const holdings = (Array.isArray(holdJson.holdings) ? holdJson.holdings : []).map((h) => ({
        ticker: normalizeSym(String(h.symbol ?? '')),
        qty: Number(h.quantity ?? 0),
        avgPrice: Number(h.costPrice ?? 0),
        ltp: Number(h.ltp ?? 0),
        pnl: Number(h.pl ?? 0),
        source: 'HOLDING',
      }));
      const positions = (Array.isArray(posJson.netPositions) ? posJson.netPositions : []).map((p) => ({
        ticker: normalizeSym(String(p.symbol ?? '')),
        qty: Number(p.netQty ?? 0),
        avgPrice: Number(p.netAvg ?? 0),
        ltp: Number(p.ltp ?? 0),
        pnl: Number(p.pl ?? 0),
        source: 'POSITION',
      }));
      return res.json({ ok: true, broker: 'FYERS', items: [...holdings, ...positions].filter((x) => x.ticker && x.qty !== 0) });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch Fyers portfolio.',
      });
    }
  });

  app.post('/api/broker/5paisa/portfolio', async (req, res) => {
    const appKey = typeof req.body?.appKey === 'string' ? req.body.appKey.trim().slice(0, 256) : '';
    const clientCode =
      typeof req.body?.clientCode === 'string' ? req.body.clientCode.trim().slice(0, 64) : '';
    const accessToken =
      typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim().slice(0, 4096) : '';
    if (!appKey || !clientCode || !accessToken) {
      return res.status(401).json({
        ok: false,
        error: '5paisa App Key, Client Code, and JWT Access Token are required.',
      });
    }
    const result = await fetchFivePaisaPortfolio({ appKey, clientCode, accessToken });
    if (!result.ok) {
      return res.status(401).json({ ok: false, error: result.error || 'Failed to fetch 5paisa portfolio.' });
    }
    return res.json({ ok: true, broker: 'FIVEPAISA', items: result.items });
  });

  // ── Automated Algo Execution & Risk Guard Endpoints ──────────────────────────
  app.get('/api/algo/status', (_req, res) => {
    res.json({
      ok: true,
      config: getAlgoRiskConfig(),
      handsFree: getHandsFreePaperAlgoStatus(),
      auditLog: getAlgoAuditLog(),
    });
  });

  app.post('/api/algo/hands-free/tick', async (_req, res) => {
    const status = await runHandsFreePaperAlgoTick({
      getDataset: getOrCreateDataset,
      manualTrigger: true,
    });
    res.json({
      ok: true,
      handsFree: status,
      trades: listManagedTrades(),
      auditLog: getAlgoAuditLog(),
    });
  });

  app.post('/api/algo/config', (req, res) => {
    const updated = updateAlgoRiskConfig(req.body || {});
    res.json({ ok: true, config: updated });
  });

  app.post('/api/algo/kill-switch', (req, res) => {
    const active = Boolean(req.body?.active);
    const updated = setKillSwitch(active);
    res.json({ ok: true, config: updated, auditLog: getAlgoAuditLog() });
  });

  app.post('/api/algo/techno-funda-autopilot', async (req, res) => {
    try {
      const mode = req.body?.mode === 'LIVE_BROKER' ? 'LIVE_BROKER' : 'PAPER';
      const rawProduct = String(req.body?.productType ?? 'INTRADAY').toUpperCase();
      const productType: 'INTRADAY' | 'CNC' | 'NRML' =
        rawProduct === 'CNC' ? 'CNC' : rawProduct === 'NRML' ? 'NRML' : 'INTRADAY';
      const defaultStrategyMode: 'ORB_15M' | 'BTST_STBT' =
        req.body?.strategyMode === 'BTST_STBT' ? 'BTST_STBT' : 'ORB_15M';
      const candidates = Array.isArray(req.body?.candidates) ? req.body.candidates.slice(0, 12) : [];
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const riskCfg = getAlgoRiskConfig();
      const istDate = getIstClockNow().dateKey;
      const dataset = getOrCreateDataset();
      const stockByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));
      const regime = evaluateMarketRegimeGovernor({
        stocks: dataset.stocks.slice(0, 510),
        tape: dataset.tape ?? [],
      });
      const attribution = computeTradeAttributionReport(listManagedTrades());
      const throttleRules = computeAttributionThrottleRules(attribution);

      if (!isTradeInitiationAllowedIst()) {
        return res.status(400).json({
          ok: false,
          error: getTradeWindowBlockReason(),
          processed: [],
          trades: listManagedTrades(),
          auditLog: getAlgoAuditLog(),
        });
      }

      if (mode === 'LIVE_BROKER') {
        const brokerId = String(brokerConfig?.brokerId ?? '').toUpperCase();
        const accessToken = String(brokerConfig?.accessToken ?? '').trim();
        if ((brokerId !== 'UPSTOX' && brokerId !== 'FYERS') || !accessToken) {
          return res.status(401).json({
            ok: false,
            error:
              brokerId === 'FIVEPAISA'
                ? '5paisa is enabled for Market Data API only (read-only). Connect Upstox or Fyers for LIVE_BROKER auto-pilot.'
                : 'Connected Upstox or Fyers credentials required for LIVE_BROKER auto-pilot.',
          });
        }
        setRuntimeBrokerSession({
          brokerId: brokerId as 'UPSTOX' | 'FYERS',
          apiKey: String(brokerConfig?.apiKey ?? '').trim(),
          accessToken,
          clientId: String(brokerConfig?.clientId ?? '').trim(),
        });
      }

      const processed: Array<{
        ticker: string;
        side: 'BUY' | 'SELL';
        qty: number;
        status: string;
        reason: string;
        orderId?: string;
      }> = [];

      const openCountStart = listManagedTrades().filter((t) => t.status !== 'CLOSED').length;
      let filledThisBatch = 0;

      for (const c of candidates) {
        const ticker = String(c?.ticker ?? '').trim().toUpperCase();
        const entry = Number(c?.entry ?? c?.cmp ?? 0);
        if (!ticker || !Number.isFinite(entry) || entry <= 0) continue;
        const cStratMode: 'ORB_15M' | 'BTST_STBT' =
          c?.strategyMode === 'BTST_STBT' ? 'BTST_STBT' : defaultStrategyMode;
        const rawSide = String(c?.side ?? '').toUpperCase();
        const signalSide: 'LONG' | 'SHORT' | 'BTST' | 'STBT' =
          rawSide === 'STBT'
            ? 'STBT'
            : rawSide === 'BTST'
            ? 'BTST'
            : rawSide === 'SHORT' || rawSide === 'SELL'
            ? 'SHORT'
            : 'LONG';
        const side: 'BUY' | 'SELL' =
          signalSide === 'SHORT' || signalSide === 'STBT' ? 'SELL' : 'BUY';
        const tradeSide: 'LONG' | 'SHORT' = side === 'SELL' ? 'SHORT' : 'LONG';
        const cProductType: 'INTRADAY' | 'CNC' | 'NRML' =
          cStratMode === 'BTST_STBT' ? 'NRML' : productType;
        const stockObj = stockByTicker.get(ticker);
        const evPead = stockObj
          ? evaluateEventGuardAndPead({
              stock: stockObj,
              calendars: dataset.calendars ?? [],
              disclosures: dataset.reg30Disclosures ?? [],
              news: dataset.news ?? [],
            })
          : null;
        const smartMoney = stockObj
          ? evaluateSmartMoneyAccumulation({
              stock: stockObj,
              mfOwnership: dataset.stockMfOwnership?.[ticker] ?? null,
            })
          : null;

        let oiWall: OiWallAssessment | null = null;
        if (riskCfg.enforceOiWallFilter && brokerConfig?.accessToken && assertAllowedIndexOiSymbol(ticker) !== null) {
          try {
            const chain = await fetchLiveOptionChainAndExpiries({
              dataset,
              symbol: ticker,
              brokerConfig,
            });
            if (chain.sourceMode === 'BROKER_LIVE') {
              oiWall = evaluateOptionChainOiWall({
                symbol: ticker,
                side: tradeSide,
                spotPrice: chain.spotPrice,
                rows: chain.rows,
              });
            }
          } catch {
            // Non-fatal if live chain check errors transiently
          }
        }

        const { initialSl, stopSource } = computeStructuralInitialSl({
          side: tradeSide,
          entryPrice: entry,
          candleLow: typeof c?.candleLow === 'number' ? c.candleLow : null,
          candleHigh: typeof c?.candleHigh === 'number' ? c.candleHigh : null,
          orH: typeof c?.orH === 'number' ? c.orH : null,
          orL: typeof c?.orL === 'number' ? c.orL : null,
        });
        const tfCtx = c?.technoFunda && typeof c.technoFunda === 'object'
          ? {
              preset: String(c.technoFunda.preset ?? 'BALANCED_QUALITY'),
              fundamentalPassed: Boolean(c.technoFunda.fundamentalPassed),
              fundamentalScore: Number(c.technoFunda.fundamentalScore ?? 0),
              techStars: typeof c?.orbStars === 'number' ? c.orbStars : undefined,
              rrgQuadrant: c.technoFunda.rrgQuadrant ?? null,
            }
          : undefined;
        const throttleMatch = matchTradeThrottleRules({
          rules: throttleRules,
          side: tradeSide,
          orbStars: typeof c?.orbStars === 'number' ? c.orbStars : undefined,
          technoFundaScore: tfCtx?.fundamentalScore,
        });
        const peadBoost = evPead?.isPeadLeader ? 1.2 : 1.0;
        const smBoost = smartMoney?.tier === 'ACCUMULATION_LEADER' ? 1.15 : 1.0;
        const compositeBoost = Math.min(1.3, peadBoost * smBoost);
        const scaledRiskInr = Math.max(
          500,
          Math.round(
            riskCfg.maxRiskPerTradeInr *
              Math.max(0.25, regime.riskScale) *
              compositeBoost *
              (throttleMatch.riskScale > 0 ? throttleMatch.riskScale : 1)
          )
        );
        const qty = computeRiskBasedQty({
          entryPrice: entry,
          initialSl,
          maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
          maxRiskPerTradeInr: scaledRiskInr,
        });

        const optRes =
          cProductType === 'INTRADAY' || cStratMode === 'BTST_STBT'
            ? await resolveAltronAtmOptionTrade({
                underlying: ticker,
                signalSide,
                spotPrice: entry,
                underlyingSl: initialSl,
                dataset,
                brokerConfig,
                maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
                maxRiskPerTradeInr: scaledRiskInr,
              })
            : null;

        if (
          optRes?.status === 'NON_FNO' &&
          (riskCfg.nonFnoPolicy === 'SKIP_NON_FNO' || tradeSide === 'SHORT')
        ) {
          const skipReason =
            riskCfg.nonFnoPolicy === 'SKIP_NON_FNO'
              ? `Skipped: ${ticker} is non-F&O (F&O-only policy active — no F&O contract assumed).`
              : `Blocked: Cash equity SHORT/STBT not allowed on non-F&O ticker ${ticker}.`;
          appendAlgoAudit({
            symbol: ticker,
            side,
            qty: 0,
            productType: cProductType,
            strategyId: cStratMode === 'BTST_STBT' ? 'ALTRON_BTST_STBT' : 'TECHNO_FUNDA_ORB',
            gateStatus: 'BLOCKED',
            reason: skipReason,
            broker: mode === 'PAPER' ? 'PAPER_DESK' : String(brokerConfig?.brokerId ?? 'BROKER'),
          });
          processed.push({
            ticker,
            side,
            qty: 0,
            status: 'BLOCKED',
            reason: skipReason,
          });
          continue;
        }

        if (optRes?.status === 'LIVE_UNAVAILABLE') {
          appendAlgoAudit({
            symbol: `${ticker} ${tradeSide === 'LONG' ? 'ATM CE' : 'ATM PE'}`,
            side: 'BUY',
            qty: 0,
            productType: cProductType,
            strategyId: cStratMode === 'BTST_STBT' ? 'ALTRON_BTST_STBT' : 'TECHNO_FUNDA_ORB',
            gateStatus: 'BLOCKED',
            reason: optRes.reason,
            broker: mode === 'PAPER' ? 'PAPER_DESK' : String(brokerConfig?.brokerId ?? 'BROKER'),
          });
          processed.push({
            ticker: `${ticker} ${tradeSide === 'LONG' ? 'ATM CE' : 'ATM PE'}`,
            side: 'BUY',
            qty: 0,
            status: 'BLOCKED',
            reason: optRes.reason,
          });
          continue;
        }

        const optTrade = optRes?.status === 'RESOLVED' ? optRes.trade : null;

        const execSymbol = optTrade ? optTrade.optionSymbol : ticker;
        const execOrderSide: 'BUY' | 'SELL' = optTrade ? 'BUY' : side;
        const execTradeSide: 'LONG' | 'SHORT' = optTrade ? 'LONG' : tradeSide;
        const execQty = optTrade ? optTrade.qty : qty;
        const execEntry = optTrade ? optTrade.entryPrice : entry;
        const sl = optTrade ? optTrade.initialSl : initialSl;
        const stratId = cStratMode === 'BTST_STBT' ? 'ALTRON_BTST_STBT' : 'TECHNO_FUNDA_ORB';
        const idemKey = `TF_AUTO::${mode}::${cStratMode}::${istDate}::${ticker}::${signalSide}`;

        const recordManagedTrade = () => {
          createManagedTrade({
            ticker: execSymbol,
            mode,
            productType: cProductType,
            strategyMode: cStratMode,
            instrumentType: optTrade ? 'OPTION' : 'EQUITY',
            underlyingTicker: ticker,
            sector: stockObj?.sector ?? (typeof c?.sector === 'string' ? c.sector : undefined),
            signalSide,
            optionType: optTrade?.optionType,
            strike: optTrade?.strike,
            expiry: optTrade?.expiry,
            lotSize: optTrade?.lotSize,
            priceSource: optTrade ? optTrade.sourceMode : 'EQ_LIVE',
            lotSizeSource: optTrade ? optTrade.lotSizeSource : 'N_A',
            side: execTradeSide,
            qty: execQty,
            entryPrice: execEntry,
            initialSl: sl,
            stopSource: optTrade ? 'BREAKOUT_CANDLES' : stopSource,
            orH: optTrade ? null : typeof c?.orH === 'number' ? c.orH : null,
            orL: optTrade ? null : typeof c?.orL === 'number' ? c.orL : null,
            tp1: optTrade
              ? optTrade.tp1
              : typeof c?.tp1 === 'number'
              ? { price: c.tp1, label: c?.tp1Label || 'Zone T1', score: c?.tp1Score ?? 2 }
              : null,
            tp2: optTrade
              ? optTrade.tp2
              : typeof c?.tp2 === 'number'
              ? { price: c.tp2, label: c?.tp2Label || 'Zone T2', score: c?.tp2Score ?? 2 }
              : null,
            tp3: optTrade
              ? optTrade.tp3
              : typeof c?.tp3 === 'number'
              ? { price: c.tp3, label: c?.tp3Label || 'Zone T3', score: c?.tp3Score ?? 2 }
              : null,
            technoFundaScore: tfCtx?.fundamentalScore,
            orbStars: typeof c?.orbStars === 'number' ? c.orbStars : undefined,
            btstScore: typeof c?.btstScore === 'number' ? c.btstScore : null,
          });
        };

        if (mode === 'PAPER') {
          const gate = evaluatePreTradeRiskGate(
            {
              symbol: execSymbol,
              side: execOrderSide,
              qty: execQty,
              orderType: 'MARKET',
              productType: cProductType,
              stopLossPrice: sl,
              strategyId: stratId,
              idempotencyKey: idemKey,
              technoFundaContext: tfCtx,
            },
            {
              estimatedPrice: execEntry,
              openPositionsCount: openCountStart + filledThisBatch,
              regime,
              eventPead: evPead,
              oiWall,
              attributionThrottle: throttleMatch,
            }
          );
          const tag = tfCtx
            ? `Funda ${tfCtx.fundamentalScore}/100 · Tech ${tfCtx.techStars ?? '?'}/7★${smartMoney ? ` · SM ${smartMoney.score}` : ''}${evPead?.isPeadLeader ? ' · PEAD' : ''}`
            : 'Techno-Funda';
          const optTag = optTrade
            ? ` · ATM ${optTrade.optionType} ${optTrade.strike} (${optTrade.expiry}, Lot ${optTrade.lotSize})`
            : '';
          const reason = gate.allowed
            ? `Paper Auto-Pilot filled ${execSymbol} @ ₹${execEntry.toFixed(2)} (${tag}${optTag} · SL ₹${sl.toFixed(2)})`
            : gate.reason;
          appendAlgoAudit({
            symbol: execSymbol,
            side: execOrderSide,
            qty: execQty,
            productType: cProductType,
            strategyId: stratId,
            gateStatus: gate.allowed ? 'FILLED' : 'BLOCKED',
            reason,
            broker: 'PAPER_DESK',
          });
          if (gate.allowed) {
            recordManagedTrade();
            filledThisBatch++;
          }
          processed.push({
            ticker: execSymbol,
            side: execOrderSide,
            qty: execQty,
            status: gate.allowed ? 'PAPER_FILLED' : 'BLOCKED',
            reason,
          });
        } else {
          const result = await routeAlgoOrder(
            {
              brokerId: String(brokerConfig.brokerId).toUpperCase() as 'UPSTOX' | 'FYERS' | 'FIVEPAISA',
              apiKey: String(brokerConfig.apiKey ?? '').trim(),
              accessToken: String(brokerConfig.accessToken ?? '').trim(),
              clientId: String(brokerConfig.clientId ?? '').trim(),
            },
            {
              symbol: execSymbol,
              side: execOrderSide,
              qty: execQty,
              orderType: 'MARKET',
              productType,
              stopLossPrice: sl,
              strategyId: 'TECHNO_FUNDA_ORB',
              idempotencyKey: idemKey,
              technoFundaContext: tfCtx,
            },
            {
              estimatedPrice: execEntry,
              regime,
              eventPead: evPead,
              oiWall,
              attributionThrottle: throttleMatch,
            }
          );
          if (result.ok) {
            recordManagedTrade();
          }
          processed.push({
            ticker: execSymbol,
            side: execOrderSide,
            qty: execQty,
            status: result.status,
            reason: result.message,
            orderId: result.orderId,
          });
        }
      }

      return res.status(200).json({
        ok: true,
        mode,
        processed,
        trades: listManagedTrades(),
        auditLog: getAlgoAuditLog(),
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Techno-Funda Auto-Pilot failed.',
      });
    }
  });

  app.post('/api/hilega-milega/scan', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawTf = String(req.body?.timeframe ?? '1d');
      const timeframe: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(rawTf)
        ? rawTf
        : '1d') as HilegaTimeframe;
      const mode = normalizeHilegaMode(req.body?.mode);
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : '';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : undefined) as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT' | undefined;
      const gateMode = req.body?.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
      const universe = normalizeHilegaUniverse(req.body?.universe);
      const skipIlliquid =
        typeof req.body?.skipIlliquid === 'boolean'
          ? req.body.skipIlliquid
          : universe === 'ALL_NSE';
      const offset = Number.isFinite(Number(req.body?.offset)) ? Number(req.body.offset) : 0;
      const limit =
        Number.isFinite(Number(req.body?.limit)) && Number(req.body.limit) > 0
          ? Number(req.body.limit)
          : undefined;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      if (brokerConfig) {
        ohlcvWarmupService.registerBrokerMeta(brokerConfig);
      }
      const tickersFilter: Set<string> | null = Array.isArray(req.body?.tickers)
        ? new Set<string>(req.body.tickers.map((t: unknown) => String(t).trim().toUpperCase()))
        : null;

      const { stocks: pool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: universe === 'CUSTOM' && !tickersFilter ? 'NIFTY_500' : universe,
        customTickers: tickersFilter,
        brokerMeta: brokerConfig,
      });

      const breadth = style === 'INVESTMENT' || style === 'POSITIONAL'
        ? computeMarketBreadthInternals(dataset.stocks)
        : null;
      const vixInst = (dataset.tape ?? []).find((t) => /VIX/i.test(t.symbol) || t.id === 'indiavix');
      const macroCycle = style === 'INVESTMENT'
        ? await getMacroCycleSnapshot({ tape: dataset.tape ?? [] })
        : null;

      const result = await scanHilegaMilegaUniverse({
        stocks: pool,
        allStocks: dataset.stocks,
        universe,
        timeframe,
        mode,
        style,
        gateMode,
        brokerMeta: brokerConfig,
        forceRefresh,
        skipIlliquid,
        offset,
        limit,
        above200DmaPct: breadth?.above200DmaPct ?? null,
        indiaVix: vixInst && vixInst.lastValue > 0 ? vixInst.lastValue : null,
        fiiStance: null,
        niftyAbove200Dma: macroCycle?.niftyDistFromMaPct !== null && macroCycle?.niftyDistFromMaPct !== undefined
          ? macroCycle.niftyDistFromMaPct > 0
          : null,
        macroCycle,
      });

      let alertsRecorded = 0;
      try {
        const rec = recordHilegaAlertsFromScan({
          rows: result.rows,
          style,
          mode,
          gateMode,
          minStars: 4,
          source: 'LIVE_SCAN',
          universe,
        });
        alertsRecorded = rec.recorded;
      } catch {
        // non-fatal ledger write
      }

      if (brokerConfig?.accessToken) {
        void recordHmOptionSignalsFromScan({
          rows: result.rows,
          style,
          minStars: 4,
          brokerMeta: brokerConfig,
        }).catch(() => {
          // non-fatal background telemetry capture
        });
      }

      let lifecycleUpdate: Record<string, number> | null = null;
      try {
        const lc = await ingestHmLifecycleSignalsFromScan({
          rows: result.rows,
          timeframe: result.timeframe,
          style,
          mode,
          gateMode,
          universe,
          minStars: 4,
          brokerMeta: brokerConfig,
          allStocks: dataset.stocks,
        });
        lifecycleUpdate = { ...lc };
      } catch {
        // non-fatal lifecycle ledger update
      }

      res.status(200).json({ ...result, alertsRecorded, lifecycleUpdate });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Hilega-Milega scan failed.',
      });
    }
  });

  // Instant DB-only lookup for saved HM scan rows (0 broker/network API calls)
  app.post('/api/hilega-milega/cached-scan', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawTf = String(req.body?.timeframe ?? '1d');
      const timeframe: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(rawTf)
        ? rawTf
        : '1d') as HilegaTimeframe;
      const mode = normalizeHilegaMode(req.body?.mode);
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : '';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : undefined) as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT' | undefined;
      const gateMode = req.body?.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
      const universe = normalizeHilegaUniverse(req.body?.universe);
      const skipIlliquid =
        typeof req.body?.skipIlliquid === 'boolean'
          ? req.body.skipIlliquid
          : universe === 'ALL_NSE';
      const { stocks: pool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: universe === 'CUSTOM' ? 'NIFTY_500' : universe,
      });
      const cached = getCachedHilegaScanRows({
        stocks: pool,
        allStocks: dataset.stocks,
        universe,
        timeframe,
        mode,
        style,
        gateMode,
        skipIlliquid,
      });
      res.status(200).json(cached);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load cached HM scan.',
      });
    }
  });

  // Seed Firestore-restored rows into server SQLite + memory cache so subsequent scans skip them
  app.post('/api/hilega-milega/cache/seed', (req, res) => {
    try {
      const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 2600) : [];
      const rawTf = String(req.body?.timeframe ?? '1d');
      const timeframe: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(rawTf)
        ? rawTf
        : '1d') as HilegaTimeframe;
      const mode = normalizeHilegaMode(req.body?.mode);
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : '';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : undefined) as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT' | undefined;
      const gateMode = req.body?.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
      const savedAtMs = Number(req.body?.savedAtMs);
      const seeded = seedHilegaScanCacheRows({
        rows,
        timeframe,
        mode,
        style,
        gateMode,
        savedAtMs: Number.isFinite(savedAtMs) ? savedAtMs : undefined,
      });
      res.status(200).json({ ok: true, ...seeded });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to seed HM scan cache.',
      });
    }
  });

  // =========================================================================
  // BROKER TRAFFIC CONTROL, MULTI-BROKER ROUTING & OHLCV WAREHOUSE ENDPOINTS
  // =========================================================================
  ohlcvWarmupService.ensureSchedulerStarted(() => getOrCreateDataset().stocks);

  app.get('/api/broker-traffic/status', (_req, res) => {
    res.status(200).json({ ok: true, ...brokerTrafficController.getStatus() });
  });

  app.post('/api/broker-traffic/reset-stats', (_req, res) => {
    brokerTrafficController.resetStats();
    res.status(200).json({ ok: true, ...brokerTrafficController.getStatus() });
  });

  app.get('/api/market-data/warehouse/stats', (_req, res) => {
    try {
      res.status(200).json({ ok: true, stats: getWarehouseStats() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load OHLCV warehouse stats.',
      });
    }
  });

  app.get('/api/warehouse/coverage', (_req, res) => {
    try {
      res.status(200).json({
        ok: true,
        coverage: getWarehouseCoverageMatrix(),
        analytics: getSetupAnalyticsStats(),
        materialization: getMaterializationStatus(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load warehouse coverage matrix.',
      });
    }
  });

  app.get('/api/warehouse/materialize/status', (_req, res) => {
    res.status(200).json({
      ok: true,
      status: getMaterializationStatus(),
      analytics: getSetupAnalyticsStats(),
    });
  });

  app.post('/api/warehouse/materialize', requireOwner, async (req, res) => {
    try {
      const rawEngines = Array.isArray(req.body?.engines) ? req.body.engines : undefined;
      const engines = rawEngines
        ? (rawEngines.filter((e: unknown) => e === 'ALTRON' || e === 'HILEGA') as Array<'ALTRON' | 'HILEGA'>)
        : undefined;
      const rawTfs = Array.isArray(req.body?.timeframes) ? req.body.timeframes : undefined;
      const timeframes = rawTfs
        ? rawTfs.filter((t: unknown) => typeof t === 'string')
        : undefined;
      const symbols = Array.isArray(req.body?.symbols)
        ? req.body.symbols.filter((s: unknown) => typeof s === 'string')
        : undefined;
      const limitSymbols = Number.isFinite(Number(req.body?.limitSymbols))
        ? Number(req.body.limitSymbols)
        : undefined;
      const sync = Boolean(req.body?.sync);

      const out = await runOfflineMaterialization({
        engines,
        timeframes,
        symbols,
        limitSymbols,
        sync,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start offline materialization.',
      });
    }
  });

  app.post('/api/analytics/query', (req, res) => {
    try {
      const out = queryLocalSetupAnalytics({
        engine:
          req.body?.engine === 'ALTRON' || req.body?.engine === 'HILEGA'
            ? req.body.engine
            : 'ALL',
        timeframe: typeof req.body?.timeframe === 'string' ? req.body.timeframe : 'ALL',
        side:
          req.body?.side === 'LONG' || req.body?.side === 'SHORT'
            ? req.body.side
            : 'ALL',
        minStars: Number.isFinite(Number(req.body?.minStars))
          ? Number(req.body.minStars)
          : undefined,
        fnoOnly: Boolean(req.body?.fnoOnly),
        fromDate: typeof req.body?.fromDate === 'string' ? req.body.fromDate : undefined,
        toDate: typeof req.body?.toDate === 'string' ? req.body.toDate : undefined,
        groupBy: (typeof req.body?.groupBy === 'string'
          ? req.body.groupBy
          : 'timeframe') as AnalyticsGroupBy,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to execute local analytics query.',
      });
    }
  });

  app.get('/api/analytics/confluence', (req, res) => {
    try {
      const out = queryAltronHilegaConfluence({
        timeframe: typeof req.query.timeframe === 'string' ? req.query.timeframe : 'ALL',
        side:
          req.query.side === 'LONG' || req.query.side === 'SHORT'
            ? (req.query.side as 'LONG' | 'SHORT')
            : 'ALL',
        limit: Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 100,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to query Altron/Hilega confluence.',
      });
    }
  });

  app.get('/api/apex/desk', (req, res) => {
    try {
      const timeframe = typeof req.query.timeframe === 'string' ? req.query.timeframe : 'ALL';
      const status = req.query.status === 'ALL' ? 'ALL' : 'OPEN';
      const rawSize = typeof req.query.sizing === 'string' ? req.query.sizing : 'ALL';
      const sizingFilter = (
        ['1.5x', '1.0x', '0.5x', 'SKIP', 'ALL'].includes(rawSize) ? rawSize : 'ALL'
      ) as SizingRecommendation | 'ALL';
      const limitRaw = Number(req.query.limit);
      const limit = Number.isFinite(limitRaw) ? limitRaw : 300;
      const futTargetMode: FuturesTargetMode =
        String(req.query.futTargetMode ?? '').toUpperCase() === 'R_MULTIPLE' ? 'R_MULTIPLE' : 'PERCENT';
      const futSlRaw = Number(req.query.futSlPct);
      const futSlPct = Number.isFinite(futSlRaw) && futSlRaw > 0 ? futSlRaw : undefined;
      const futTargets =
        typeof req.query.futTargets === 'string' && req.query.futTargets.trim()
          ? parseFuturesTargetLadder(req.query.futTargets, normalizeJournalTimeframe(timeframe))
          : undefined;
      const futMarginRaw = Number(req.query.futMarginPct);
      const futMarginPct = Number.isFinite(futMarginRaw) && futMarginRaw >= 5 ? futMarginRaw : undefined;
      const futSlipRaw = Number(req.query.futSlippageBps);
      const futSlippageBps = Number.isFinite(futSlipRaw) && futSlipRaw >= 0 ? futSlipRaw : undefined;
      const out = getApexDeskSnapshot({
        timeframe,
        status,
        sizingFilter,
        limit,
        futTargetMode,
        futSlPct,
        futTargets,
        futMarginPct,
        futSlippageBps,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load Apex Desk.',
      });
    }
  });

  app.get('/api/apex/head-to-head', (_req, res) => {
    try {
      res.status(200).json(getHeadToHeadAnalytics());
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load head-to-head analytics.',
      });
    }
  });

  app.get('/api/apex/brief', (req, res) => {
    try {
      const mode = req.query.mode === 'post' ? 'post' : 'morning';
      res.status(200).json(generateApexBrief(mode));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to generate Apex brief.',
      });
    }
  });

  // Autonomous Candle-Close Algo Orchestrator (PAPER / SEMI_AUTO)
  app.get('/api/algo/orchestrator/status', (_req, res) => {
    res.status(200).json({ ok: true, status: getOrchestratorStatus() });
  });

  app.post('/api/algo/orchestrator/config', (req, res) => {
    try {
      const status = updateOrchestratorConfig(req.body ?? {});
      res.status(200).json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid config.' });
    }
  });

  app.post('/api/algo/orchestrator/webhook-token', (_req, res) => {
    res.status(200).json(ensureOrchestratorWebhookToken());
  });

  app.post('/api/algo/orchestrator/webhook/:token', (req, res) => {
    const b = req.body ?? {};
    const out = handleTradingViewWebhook({
      token: String(req.params.token ?? ''),
      ticker: String(b.ticker ?? b.symbol ?? ''),
      action: String(b.action ?? b.side ?? (typeof req.body === 'string' ? req.body : 'buy')),
      timeframe: typeof b.timeframe === 'string' ? b.timeframe : undefined,
      price: Number.isFinite(Number(b.price)) ? Number(b.price) : undefined,
    });
    res.status(out.status).json(out);
  });

  app.post('/api/algo/orchestrator/preset', (req, res) => {
    const presetRaw = String(req.body?.preset ?? '').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(ORCHESTRATOR_PRESETS, presetRaw)) {
      res.status(400).json({ ok: false, error: `Invalid preset: ${presetRaw}` });
      return;
    }
    const out = applyOrchestratorPreset(presetRaw as Exclude<OrchestratorPresetId, 'CUSTOM'>);
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.post('/api/algo/orchestrator/recalc-preview', (req, res) => {
    try {
      res.status(200).json(recalcOrchestratorPreview(req.body ?? {}));
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Preview recalculation failed.',
      });
    }
  });

  app.get('/api/algo/orchestrator/readiness', (_req, res) => {
    res.status(200).json({ ok: true, readiness: getOrchestratorReadiness() });
  });

  app.post('/api/algo/orchestrator/test-telegram', async (_req, res) => {
    try {
      const out = await sendTestTelegramPing();
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Telegram test ping failed.',
      });
    }
  });

  app.post('/api/algo/orchestrator/reset-ledger', (_req, res) => {
    res.status(200).json(resetPaperLedger());
  });

  // Live WebSocket -> SQLite Bar Recorder (0 REST HTTP 429 calls during market hours)
  app.get('/api/warehouse/ws-recorder/status', (_req, res) => {
    res.status(200).json({ ok: true, status: wsCandleRecorder.getStatus() });
  });

  app.post('/api/warehouse/ws-recorder/config', requireOwner, (req, res) => {
    const status = wsCandleRecorder.updateConfig(req.body ?? {});
    res.status(200).json({ ok: true, status });
  });

  app.post('/api/warehouse/ws-recorder/flush', requireOwner, (_req, res) => {
    const result = wsCandleRecorder.flush();
    res.status(200).json({ ok: true, ...result, status: wsCandleRecorder.getStatus() });
  });

  app.post('/api/warehouse/ws-recorder/sync-options', requireOwner, async (_req, res) => {
    try {
      const result = await wsCandleRecorder.syncActiveOptionContracts();
      res.status(200).json({ ...result, status: wsCandleRecorder.getStatus() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Option contract sync failed.',
      });
    }
  });

  app.post('/api/algo/orchestrator/tick', (req, res) => {
    try {
      const result = runOrchestratorBarCloseTick({
        manualDryRun: Boolean(req.body?.manualDryRun),
        ignoreMarketCutoff: Boolean(req.body?.ignoreMarketCutoff),
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Tick failed.' });
    }
  });

  app.post('/api/algo/orchestrator/approve', (req, res) => {
    const key = String(req.body?.idempotencyKey ?? '');
    const decision = req.body?.decision === 'SKIP' ? 'SKIP' : 'APPROVE';
    const out = decidePendingCard(key, decision);
    res.status(out.ok ? 200 : 404).json(out);
  });

  app.post('/api/algo/orchestrator/square-off', (_req, res) => {
    res.status(200).json(squareOffAllPaperPositions());
  });

  app.get('/api/theta/iv-scanner', (req, res) => {
    try {
      const regimeRaw = String(req.query.regime ?? 'ALL').toUpperCase();
      const verdictRaw = String(req.query.verdict ?? 'ALL').toUpperCase();
      const sourceModeRaw = String(req.query.sourceMode ?? 'ALL').toUpperCase();
      const optTypeRaw = String(req.query.optType ?? 'ALL').toUpperCase();
      const minObsRaw = Number(req.query.minObs);
      const minDteRaw = req.query.minDte !== undefined && req.query.minDte !== '' ? Number(req.query.minDte) : null;
      const maxDteRaw = req.query.maxDte !== undefined && req.query.maxDte !== '' ? Number(req.query.maxDte) : null;
      const minIvpRaw = req.query.minIvp !== undefined && req.query.minIvp !== '' ? Number(req.query.minIvp) : null;
      const result = scanIvAndVrp({
        regime: (['VERY_RICH', 'RICH', 'FAIR', 'CHEAP', 'ALL'].includes(regimeRaw)
          ? regimeRaw
          : 'ALL') as VrpRegime | 'ALL',
        verdict: (['SELL_CANDIDATE', 'SPREAD_ONLY', 'WATCH', 'AVOID', 'ALL'].includes(verdictRaw)
          ? verdictRaw
          : 'ALL') as SellerVerdict | 'ALL',
        sourceMode: (['BROKER_ONLY', 'ALL', 'MISSING'].includes(sourceModeRaw)
          ? sourceModeRaw
          : 'ALL') as 'BROKER_ONLY' | 'ALL' | 'MISSING',
        minObs: Number.isFinite(minObsRaw) ? minObsRaw : 3,
        minDte: minDteRaw !== null && Number.isFinite(minDteRaw) ? minDteRaw : null,
        maxDte: maxDteRaw !== null && Number.isFinite(maxDteRaw) ? maxDteRaw : null,
        minIvp: minIvpRaw !== null && Number.isFinite(minIvpRaw) ? minIvpRaw : null,
        optType: optTypeRaw === 'CE' || optTypeRaw === 'PE' ? optTypeRaw : 'ALL',
        search: typeof req.query.search === 'string' ? req.query.search : '',
        forceRefresh: req.query.refresh === 'true',
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to run IV scanner.',
      });
    }
  });

  app.get('/api/theta/symbol-detail', (req, res) => {
    try {
      const ticker = typeof req.query.ticker === 'string' ? req.query.ticker : '';
      const out = getThetaSymbolDetail(ticker);
      res.status(out.ok ? 200 : 404).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load symbol detail.',
      });
    }
  });

  app.get('/api/theta/broker-iv/status', (_req, res) => {
    res.status(200).json({ ok: true, status: getBrokerIvStatus() });
  });

  app.get('/api/theta/broker-iv/history', (req, res) => {
    const ticker = typeof req.query.ticker === 'string' ? req.query.ticker : '';
    res.status(200).json({ ok: true, ticker: ticker.toUpperCase(), history: getBrokerIvHistory(ticker) });
  });

  app.post('/api/theta/broker-iv/snapshot', async (req, res) => {
    try {
      const tickers = Array.isArray(req.body?.tickers) ? req.body.tickers.map(String) : undefined;
      const maxTickers = typeof req.body?.maxTickers === 'number' ? req.body.maxTickers : 220;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : null;
      const result = await runBrokerIvSnapshotBatch({ tickers, maxTickers, brokerConfig });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Broker IV snapshot batch failed.',
      });
    }
  });

  // Chartink-Style No-Code Strategy Lab & Instant Local Screener (0 API calls)
  app.post('/api/scanner/chartink/run', (req, res) => {
    try {
      const group = req.body?.group as ChartinkGroup;
      const universe = (['ALL', 'NIFTY_50', 'NIFTY_500', 'FNO'].includes(String(req.body?.universe))
        ? String(req.body.universe)
        : 'FNO') as ChartinkUniverse;
      if (!group || group.type !== 'group' || !Array.isArray(group.children)) {
        res.status(400).json({ ok: false, error: 'Valid rule group is required.' });
        return;
      }
      res.status(200).json(runChartinkScan({ group, universe }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Scan failed.' });
    }
  });

  app.post('/api/scanner/chartink/backtest', (req, res) => {
    try {
      const group = req.body?.group as ChartinkGroup;
      const universe = (['ALL', 'NIFTY_50', 'NIFTY_500', 'FNO'].includes(String(req.body?.universe))
        ? String(req.body.universe)
        : 'FNO') as ChartinkUniverse;
      const bt = req.body?.bt as ChartinkBacktestParams;
      if (!group || group.type !== 'group' || !bt) {
        res.status(400).json({ ok: false, error: 'Valid rule group and backtest params required.' });
        return;
      }
      res.status(200).json(runChartinkBacktest({ group, universe, bt }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Backtest failed.' });
    }
  });

  app.get('/api/scanner/chartink/saved', (_req, res) => {
    res.status(200).json({ ok: true, scans: loadSavedChartinkScans() });
  });

  app.post('/api/scanner/chartink/saved', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const group = req.body?.group as ChartinkGroup;
    if (!group || group.type !== 'group') {
      res.status(400).json({ ok: false, error: 'Valid rule group required.' });
      return;
    }
    const scans = saveChartinkScan({
      id: typeof req.body?.id === 'string' ? req.body.id : undefined,
      name: String(req.body?.name || 'Untitled Scan'),
      universe: (['ALL', 'NIFTY_50', 'NIFTY_500', 'FNO'].includes(String(req.body?.universe))
        ? String(req.body.universe)
        : 'FNO') as ChartinkUniverse,
      group,
      lastMatchCount: typeof req.body?.lastMatchCount === 'number' ? req.body.lastMatchCount : undefined,
    });
    res.status(200).json({ ok: true, scans });
  });

  app.delete('/api/scanner/chartink/saved/:id', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const scans = deleteSavedChartinkScan(String(req.params.id || ''));
    res.status(200).json({ ok: true, scans });
  });

  app.post('/api/scanner/chartink/alert-telegram', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const group = req.body?.group as ChartinkGroup;
      const universe = (['ALL', 'NIFTY_50', 'NIFTY_500', 'FNO'].includes(String(req.body?.universe))
        ? String(req.body.universe)
        : 'FNO') as ChartinkUniverse;
      const name = String(req.body?.name || 'Custom No-Code Scan');
      const scan = runChartinkScan({ group, universe });
      const html = formatChartinkTelegramHtml({
        name,
        universe,
        summaryText: scan.summaryText,
        matches: scan.matches,
      });
      const owners = telegramBotService.getConfig().ownerChatIds ?? [];
      if (owners.length === 0) {
        res.status(400).json({ ok: false, error: 'No owner Telegram chat ID configured.' });
        return;
      }
      let sent = 0;
      for (const cid of owners) {
        const r = await telegramBotService.sendHtmlMessage(cid, html);
        if (r.ok) sent++;
      }
      res.status(sent > 0 ? 200 : 502).json({
        ok: sent > 0,
        sent,
        matchCount: scan.matchCount,
        ...(sent === 0 ? { error: 'Telegram delivery failed.' } : {}),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Telegram alert failed.' });
    }
  });

  app.get('/api/theta/vrp-curve', (_req, res) => {
    try {
      res.status(200).json(getVrpAlphaCurve());
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compute VRP curve.',
      });
    }
  });

  app.get('/api/theta/short-sl-sweep', (req, res) => {
    try {
      const minVrpParam = req.query.minVrp;
      const minVrpPct =
        minVrpParam !== undefined && minVrpParam !== 'ALL' && minVrpParam !== ''
          ? Number(minVrpParam)
          : null;
      const minDteParam = req.query.minDte;
      const minDte =
        minDteParam !== undefined && minDteParam !== 'ALL' && minDteParam !== ''
          ? Number(minDteParam)
          : null;
      const includeCosts = req.query.includeCosts !== 'false';
      const costPctRaw = Number(req.query.costPct);
      const costPct = Number.isFinite(costPctRaw) ? costPctRaw : 0.5;
      res.status(200).json(runThetaShortSlSweep({ minVrpPct, minDte, includeCosts, costPct }));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to run short SL sweep.',
      });
    }
  });

  app.get('/api/apex/session-windows', (req, res) => {
    try {
      const engine = req.query.engine === 'HILEGA' ? 'HILEGA' : 'ALTRON';
      res.status(200).json(getSessionWindowAnalytics(engine));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load session window analytics.',
      });
    }
  });

  app.get('/api/apex/quant-journal', (req, res) => {
    try {
      const timeframe = normalizeJournalTimeframe(
        typeof req.query.timeframe === 'string' ? req.query.timeframe : '15m'
      );
      const mode: 'OPTIONS' | 'FUTURES' =
        String(req.query.mode ?? 'OPTIONS').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'OPTIONS';
      const slRaw = Number(req.query.slPct);
      const costRaw = Number(req.query.costPct);
      const holdRaw = Number(req.query.maxHoldDays);
      const targets =
        mode === 'FUTURES'
          ? parseFuturesTargetLadder(
              typeof req.query.targets === 'string' ? req.query.targets : undefined,
              timeframe
            )
          : parseAndValidateTargetLadder(
              typeof req.query.targets === 'string' ? req.query.targets : undefined,
              timeframe
            );
      const splitRaw = String(req.query.exitSplit ?? 'WHOLE_LOT_TRAIL').toUpperCase();
      const validExitModes = [
        'WHOLE_LOT_TRAIL',
        'ALL_AT_T1',
        'WHOLE_LOT_T2',
        'WHOLE_LOT_T3',
        'TWO_STEP',
        'EVEN_THIRDS',
        'FRONT_LOADED',
      ] as const;
      const exitSplit = (validExitModes.includes(splitRaw as (typeof validExitModes)[number])
        ? splitRaw
        : 'WHOLE_LOT_TRAIL') as (typeof validExitModes)[number];
      const gradeRaw = String(req.query.gradeFilter ?? 'ALL').toUpperCase();
      const gradeFilter =
        gradeRaw === 'APP' || gradeRaw === 'AP_PLUS' ? gradeRaw : 'ALL';
      const sideRaw = String(req.query.side ?? 'ALL').toUpperCase();
      const side = sideRaw === 'LONG' || sideRaw === 'SHORT' ? sideRaw : 'ALL';
      const cutoff = normalizeSessionCutoff(String(req.query.cutoff ?? 'ALL'));
      const wRaw = typeof req.query.weightingMode === 'string' ? req.query.weightingMode : undefined;
      const slotRaw = Number(req.query.slotPct);
      const riskRaw = Number(req.query.riskPct);
      const marginRaw = Number(req.query.marginPct);
      const payload = getEdgeDeskQuantJournal({
        mode,
        timeframe,
        targets,
        maxHoldDays: Number.isFinite(holdRaw) ? clampMaxHoldDays(holdRaw, timeframe) : undefined,
        slPct:
          mode === 'FUTURES'
            ? Number.isFinite(slRaw) && slRaw >= 0.15
              ? Math.min(10, slRaw)
              : undefined
            : clampSlPct(Number.isFinite(slRaw) ? slRaw : undefined, timeframe),
        costPct: Number.isFinite(costRaw) ? costRaw : mode === 'FUTURES' ? 0.08 : 1.2,
        exitSplit,
        gradeFilter,
        orbOnly: req.query.orbOnly === 'true',
        regimeOnly: req.query.regimeOnly === 'true',
        side,
        cutoff,
        sector: typeof req.query.sector === 'string' ? req.query.sector : 'ALL',
        search: typeof req.query.search === 'string' ? req.query.search : '',
        weightingMode: wRaw as never,
        slotPct: Number.isFinite(slotRaw) && slotRaw > 0 ? slotRaw : undefined,
        riskPct: Number.isFinite(riskRaw) && riskRaw > 0 ? riskRaw : undefined,
        marginPct: Number.isFinite(marginRaw) && marginRaw >= 5 ? Math.min(100, marginRaw) : undefined,
        closedOnly: req.query.closedOnly === 'true',
        rubricVersion: String(req.query.rubricVersion ?? 'v1').toLowerCase() === 'v2' ? 'v2' : 'v1',
        dedupeMode:
          String(req.query.dedupeMode ?? 'NONE').toUpperCase() === 'NO_OVERLAP'
            ? 'NO_OVERLAP'
            : String(req.query.dedupeMode ?? 'NONE').toUpperCase() === 'FIRST_PER_DAY'
            ? 'FIRST_PER_DAY'
            : 'NONE',
        maxRvol:
          req.query.maxRvol !== undefined && req.query.maxRvol !== '' && Number.isFinite(Number(req.query.maxRvol))
            ? Number(req.query.maxRvol)
            : undefined,
        maxVrpPct:
          req.query.maxVrpPct !== undefined && req.query.maxVrpPct !== '' && Number.isFinite(Number(req.query.maxVrpPct))
            ? Number(req.query.maxVrpPct)
            : undefined,
        tightBasisOnly: req.query.tightBasisOnly === 'true',
        alignedOiOnly: req.query.alignedOiOnly === 'true',
        crownJewelOnly: req.query.crownJewelOnly === 'true',
        crownJewelMode:
          String(req.query.crownJewelMode ?? 'BALANCED').toUpperCase() === 'ULTRA_STRICT'
            ? 'ULTRA_STRICT'
            : 'BALANCED',
        maxCapPerTrade:
          req.query.maxCapPerTrade !== undefined &&
          req.query.maxCapPerTrade !== '' &&
          Number.isFinite(Number(req.query.maxCapPerTrade))
            ? Number(req.query.maxCapPerTrade)
            : undefined,
      });
      res.status(200).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to build Edge Desk Quant Journal.',
      });
    }
  });

  app.get('/api/apex/chrono-audit', (req, res) => {
    try {
      const slRaw = Number(req.query.slPct);
      const costRaw = Number(req.query.costPct);
      const splitRaw = String(req.query.exitSplit ?? 'EVEN_THIRDS').toUpperCase();
      const exitSplit = (
        ['EVEN_THIRDS', 'FRONT_LOADED', 'TWO_STEP', 'ALL_AT_T1'].includes(splitRaw)
          ? splitRaw
          : 'EVEN_THIRDS'
      ) as SlExitSplitPreset;
      res.status(200).json(
        getChronologicalApexAudit({
          slPct: Number.isFinite(slRaw) ? slRaw : 20,
          exitSplit,
          costPct: Number.isFinite(costRaw) ? costRaw : 0.5,
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Chronological audit failed.',
      });
    }
  });

  app.get('/api/apex/sl-sweep', (req, res) => {
    try {
      const engine = req.query.engine === 'ALTRON' ? 'ALTRON' : 'HILEGA';
      const beAfterT1 = req.query.beAfterT1 !== 'false';
      const includeCosts = req.query.includeCosts === 'true';
      const cutoff = normalizeSessionCutoff(typeof req.query.cutoff === 'string' ? req.query.cutoff : 'ALL');
      const costPctRaw = Number(req.query.costPct);
      const costPct = Number.isFinite(costPctRaw) ? costPctRaw : 0.5;
      const exitSplitRaw = String(req.query.exitSplit ?? 'EVEN_THIRDS').toUpperCase();
      const exitSplit = (
        ['EVEN_THIRDS', 'FRONT_LOADED', 'TWO_STEP', 'ALL_AT_T1'].includes(exitSplitRaw)
          ? exitSplitRaw
          : 'EVEN_THIRDS'
      ) as 'EVEN_THIRDS' | 'FRONT_LOADED' | 'TWO_STEP' | 'ALL_AT_T1';
      res.status(200).json(runOptionSlSweep({ engine, beAfterT1, includeCosts, costPct, cutoff, exitSplit }));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to run SL sweep.',
      });
    }
  });

  app.post('/api/apex/oi-snapshot', (req, res) => {
    try {
      const oiMap =
        req.body?.oiMap && typeof req.body.oiMap === 'object' ? req.body.oiMap : {};
      res.status(200).json(applyOiSnapshotToLifecycle(oiMap));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to apply OI snapshot.',
      });
    }
  });

  app.get('/api/market-data/warmup/status', (_req, res) => {
    res.status(200).json({ ok: true, status: ohlcvWarmupService.getStatus() });
  });

  app.post('/api/market-data/warmup/start', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawUni = String(req.body?.universe ?? 'FNO_ALL').toUpperCase();
      const universe: WarmupUniverse =
        rawUni === 'NIFTY50' || rawUni === 'NIFTY_500' ? rawUni : 'FNO_ALL';
      const intervals = Array.isArray(req.body?.intervals)
        ? req.body.intervals.map((v: unknown) => String(v))
        : ['1d', '1w'];
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      if (typeof req.body?.autoScheduleEnabled === 'boolean') {
        ohlcvWarmupService.setAutoSchedule(req.body.autoScheduleEnabled);
      }
      const result = await ohlcvWarmupService.startWarmup({
        baseStocks: dataset.stocks,
        universe,
        intervals: intervals as Array<'5m' | '15m' | '1h' | '1d' | '1w' | '1M'>,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start warm-up.',
      });
    }
  });

  app.post('/api/market-data/warmup/stop', (req, res) => {
    if (typeof req.body?.autoScheduleEnabled === 'boolean') {
      ohlcvWarmupService.setAutoSchedule(req.body.autoScheduleEnabled);
    }
    res.status(200).json({ ok: true, status: ohlcvWarmupService.stopWarmup() });
  });

  app.post('/api/market-data/warmup/schedule', (req, res) => {
    ohlcvWarmupService.setAutoSchedule(Boolean(req.body?.enabled));
    res.status(200).json({ ok: true, status: ohlcvWarmupService.getStatus() });
  });

  app.get('/api/hilega-milega/universes', async (_req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const counts = await getHilegaUniverseCounts({ baseStocks: dataset.stocks });
      res.status(200).json({ ok: true, counts });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load universe counts.',
      });
    }
  });

  app.post('/api/hilega-milega/backtest', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : 'SWING';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : 'SWING') as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
      const mode = normalizeHilegaMode(req.body?.mode);
      const gateMode = req.body?.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
      const directionMode = req.body?.directionMode === 'LONG_ONLY' ? 'LONG_ONLY' : 'BOTH';
      const capitalPerTradeInr = Number(req.body?.capitalPerTradeInr) || 100000;
      const maxHoldBars = Number.isFinite(Number(req.body?.maxHoldBars)) && Number(req.body?.maxHoldBars) > 0
        ? Number(req.body.maxHoldBars)
        : undefined;
      const targetRMultiple = Number.isFinite(Number(req.body?.targetRMultiple)) && Number(req.body?.targetRMultiple) > 0
        ? Number(req.body.targetRMultiple)
        : undefined;
      const maxSymbols = Math.max(5, Math.min(500, Number(req.body?.maxSymbols) || 25));
      const universe = normalizeHilegaUniverse(req.body?.universe);
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const tickersFilter: Set<string> | null = Array.isArray(req.body?.tickers)
        ? new Set<string>(req.body.tickers.map((t: unknown) => String(t).trim().toUpperCase()))
        : null;
      const { stocks: pool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: universe === 'CUSTOM' && !tickersFilter ? 'NIFTY_500' : universe,
        customTickers: tickersFilter,
        brokerMeta: brokerConfig,
      });

      const payload = await runHilegaServerBacktest({
        stocks: pool,
        style,
        mode,
        gateMode,
        directionMode,
        capitalPerTradeInr,
        maxHoldBars,
        targetRMultiple,
        maxSymbols,
        brokerMeta: brokerConfig,
        forceRefresh,
      });
      res.status(200).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Hilega-Milega backtest failed.',
      });
    }
  });

  app.post('/api/hilega-milega/quant-journal', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : 'SWING';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : 'SWING') as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
      const mode = normalizeHilegaMode(req.body?.mode);
      const gateMode = req.body?.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
      const rawMinStars = Number(req.body?.minStars);
      const minStars = ([7, 6, 5, 4].includes(rawMinStars) ? rawMinStars : 4) as 7 | 6 | 5 | 4;
      const directionMode = req.body?.directionMode === 'LONG_ONLY' ? 'LONG_ONLY' : 'BOTH';
      const maxSymbols = Math.max(5, Math.min(500, Number(req.body?.maxSymbols) || 25));
      const universe = normalizeHilegaUniverse(req.body?.universe);
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const tickersFilter: Set<string> | null = Array.isArray(req.body?.tickers)
        ? new Set<string>(req.body.tickers.map((t: unknown) => String(t).trim().toUpperCase()))
        : null;
      const { stocks: pool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: universe === 'CUSTOM' && !tickersFilter ? 'NIFTY_500' : universe,
        customTickers: tickersFilter,
        brokerMeta: brokerConfig,
      });

      const payload = await buildOrRefreshHilegaQuantJournal({
        stocks: pool,
        style,
        mode,
        gateMode,
        minStars,
        directionMode,
        maxSymbols,
        brokerMeta: brokerConfig,
        forceRefresh,
      });
      res.status(200).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Hilega-Milega quant journal failed.',
      });
    }
  });

  app.post('/api/hilega-milega/review', async (req, res) => {
    try {
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : 'ALL';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : 'ALL') as 'ALL' | 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
      const minStars = Number.isFinite(Number(req.body?.minStars)) ? Number(req.body.minStars) : 0;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const report = await buildHilegaReviewReport({
        style,
        minStars,
        brokerMeta: brokerConfig,
        forceRefresh,
      });
      res.status(200).json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Hilega-Milega review failed.',
      });
    }
  });

  app.get('/api/hilega-milega/option-history/summary', async (req, res) => {
    try {
      const seriesId = typeof req.query.seriesId === 'string' && req.query.seriesId.trim()
        ? req.query.seriesId.trim()
        : undefined;
      const t1 = Number(req.query.t1);
      const t2 = Number(req.query.t2);
      const t3 = Number(req.query.t3);
      const thresholds: [number, number, number] | undefined =
        Number.isFinite(t1) && t1 > 0 && Number.isFinite(t2) && t2 > 0 && Number.isFinite(t3) && t3 > 0
          ? [t1, t2, t3]
          : undefined;
      const filter = {
        style: typeof req.query.style === 'string' ? req.query.style : undefined,
        minStars: Number.isFinite(Number(req.query.minStars)) ? Number(req.query.minStars) : undefined,
        side:
          req.query.side === 'LONG' || req.query.side === 'SHORT'
            ? (req.query.side as 'LONG' | 'SHORT')
            : undefined,
        signal: typeof req.query.signal === 'string' ? req.query.signal : undefined,
        family: typeof req.query.family === 'string' ? req.query.family : undefined,
        sector: typeof req.query.sector === 'string' ? req.query.sector : undefined,
        intelAlignment:
          typeof req.query.intelAlignment === 'string' ? req.query.intelAlignment : undefined,
      };
      const summary = await getHmOptionHistorySummary({ seriesId, filter, thresholds });
      res.status(200).json(summary);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load HM option history.',
      });
    }
  });

  app.get('/api/hilega-milega/option-history/signals', async (req, res) => {
    try {
      const seriesId = typeof req.query.seriesId === 'string' && req.query.seriesId.trim()
        ? req.query.seriesId.trim()
        : undefined;
      const filter = {
        tradingDateIst:
          typeof req.query.tradingDateIst === 'string' ? req.query.tradingDateIst : undefined,
        style: typeof req.query.style === 'string' ? req.query.style : undefined,
        minStars: Number.isFinite(Number(req.query.minStars)) ? Number(req.query.minStars) : undefined,
        side:
          req.query.side === 'LONG' || req.query.side === 'SHORT'
            ? (req.query.side as 'LONG' | 'SHORT')
            : undefined,
        signal: typeof req.query.signal === 'string' ? req.query.signal : undefined,
        family: typeof req.query.family === 'string' ? req.query.family : undefined,
        sector: typeof req.query.sector === 'string' ? req.query.sector : undefined,
        intelAlignment:
          typeof req.query.intelAlignment === 'string' ? req.query.intelAlignment : undefined,
      };
      const out = await listHmOptionSignalsFiltered({ seriesId, filter });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to list HM option signals.',
      });
    }
  });

  app.get('/api/hilega-milega/option-history/export.csv', async (req, res) => {
    try {
      const seriesId = typeof req.query.seriesId === 'string' && req.query.seriesId.trim()
        ? req.query.seriesId.trim()
        : undefined;
      const out = await listHmOptionSignalsFiltered({ seriesId });
      const csv = serializeHmOptionSignalsToCsv(out.rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hilega_option_history_${out.seriesId}.csv"`
      );
      res.status(200).send(csv);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to export HM option history CSV.',
      });
    }
  });

  app.get('/api/hilega-milega/option-history/backfill/status', (_req, res) => {
    res.status(200).json({ ok: true, ...getHmBackfillStatusSnapshot() });
  });

  app.post('/api/hilega-milega/option-history/sync-from-lifecycle', async (_req, res) => {
    try {
      const out = await syncHmOptionHistoryFromLifecycle();
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to sync HM option history from lifecycle.',
      });
    }
  });

  app.post('/api/hilega-milega/option-history/backfill', async (req, res) => {
    try {
      const seriesId = typeof req.body?.seriesId === 'string' ? req.body.seriesId.trim() : undefined;
      const mode = req.body?.mode === 'FULL_RESCAN' ? 'FULL_RESCAN' : 'FAST_RESUME';
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const out = await startHmExpiryHistoricalBackfill({
        seriesId,
        mode,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start HM option backfill.',
      });
    }
  });

  app.post('/api/hilega-milega/option-history/record', async (req, res) => {
    try {
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toUpperCase() : 'SWING';
      const style = (['INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'].includes(rawStyle)
        ? rawStyle
        : 'SWING') as 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
      const minStars = Number.isFinite(Number(req.body?.minStars)) ? Number(req.body.minStars) : 4;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      const out = await recordHmOptionSignalsFromScan({
        rows,
        style,
        minStars,
        brokerMeta: brokerConfig,
      });
      res.status(200).json({ ok: true, ...out });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to record HM option history.',
      });
    }
  });

  app.get('/api/hilega-milega/lifecycle', (req, res) => {
    try {
      const timeframe = typeof req.query.timeframe === 'string' ? req.query.timeframe : 'ALL';
      const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
      const fnoOnly = req.query.fnoOnly === 'true' || req.query.fnoOnly === '1';
      const side = typeof req.query.side === 'string' ? req.query.side : 'ALL';
      const signal = typeof req.query.signal === 'string' ? req.query.signal : 'ALL';
      const rawSource = typeof req.query.source === 'string' ? req.query.source.toUpperCase() : 'ALL';
      const source = rawSource === 'REPLAY' || rawSource === 'LIVE' ? rawSource : 'ALL';
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const minStars = Number.isFinite(Number(req.query.minStars)) ? Number(req.query.minStars) : undefined;
      const rrgQuadrant = typeof req.query.rrg === 'string' ? req.query.rrg : 'ALL';
      const vgmGrade = typeof req.query.vgm === 'string' ? req.query.vgm : 'ALL';
      const oiBuildup = typeof req.query.oi === 'string' ? req.query.oi : 'ALL';
      const intelAlignment = typeof req.query.intel === 'string' ? req.query.intel : 'ALL';
      const convictionTier = typeof req.query.conviction === 'string' ? req.query.conviction : 'ALL';
      const altronConfluenceOnly = req.query.confluenceOnly === 'true' || req.query.confluenceOnly === '1';
      const report = getHmLifecycleReport({
        timeframe,
        status,
        fnoOnly,
        side,
        signal,
        source,
        search,
        minStars,
        rrgQuadrant,
        vgmGrade,
        oiBuildup,
        intelAlignment,
        convictionTier,
        altronConfluenceOnly,
        limit: 1000,
      });
      res.status(200).json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load signal lifecycle report.',
      });
    }
  });

  app.get('/api/hilega-milega/lifecycle/backfill-closed/status', (_req, res) => {
    res.status(200).json({ ok: true, status: getClosedOptionBackfillStatus() });
  });

  app.post('/api/hilega-milega/lifecycle/backfill-closed', (req, res) => {
    try {
      const timeframe =
        typeof req.body?.timeframe === 'string' && req.body.timeframe.trim()
          ? req.body.timeframe.trim()
          : 'ALL';
      const maxTrades = Number.isFinite(Number(req.body?.maxTrades))
        ? Number(req.body.maxTrades)
        : 500;
      const paceMs = Number.isFinite(Number(req.body?.paceMs))
        ? Number(req.body.paceMs)
        : 2500;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const out = startClosedOptionBackfill({
        timeframe,
        maxTrades,
        paceMs,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start closed-option backfill.',
      });
    }
  });

  app.post('/api/hilega-milega/lifecycle/backfill-closed/stop', (_req, res) => {
    res.status(200).json({ ok: true, status: stopClosedOptionBackfill() });
  });

  // Multi-Broker Free Data & Backfill Session Pool (UPSTOX / FYERS / FIVEPAISA — in-memory only)
  app.get('/api/brokers/pool', (_req, res) => {
    res.status(200).json({ ok: true, pool: getPoolStatusSafe() });
  });

  app.post('/api/brokers/pool', requireOwner, (req, res) => {
    const body = req.body ?? {};
    let updated = 0;
    if (Array.isArray(body.profiles)) {
      updated = upsertManyBrokerSessions(body.profiles);
    } else if (body.brokerId && body.accessToken) {
      if (upsertBrokerSession(body)) updated = 1;
    }
    res.status(200).json({ ok: true, updated, pool: getPoolStatusSafe() });
  });

  app.delete('/api/brokers/pool/:brokerId', requireOwner, (req, res) => {
    const removed = removeBrokerSession(req.params.brokerId);
    res.status(200).json({ ok: true, removed, pool: getPoolStatusSafe() });
  });

  // Dedicated Futures SQLite Warehouse (Phase 1)
  app.get('/api/futures/db/status', (_req, res) => {
    try {
      const out = getFuturesWarehouseStatus();
      const ws = wsCandleRecorder.getStatus();
      res.status(200).json({
        ok: true,
        ...out,
        wsRecorder: {
          enabled: ws.enabled,
          recordActiveFutures: ws.recordActiveFutures,
          registeredFuturesContracts: ws.registeredFuturesContracts,
          futuresBarsFlushed: ws.futuresBarsFlushed,
          lastFuturesSyncAtIso: ws.lastFuturesSyncAtIso,
          stallWarning: ws.stallWarning,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to read futures warehouse status.',
      });
    }
  });

  app.post('/api/futures/db/sync-contracts', requireOwner, async (_req, res) => {
    try {
      const synced = await syncFuturesContractMaster();
      const wsSync = await wsCandleRecorder.syncActiveFuturesContracts();
      res.status(200).json({ ...synced, wsSync });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to sync futures contracts.',
      });
    }
  });

  app.get('/api/futures/db/backfill/status', (_req, res) => {
    res.status(200).json({ ok: true, status: getFuturesBackfillStatus() });
  });

  app.post('/api/futures/db/backfill', requireOwner, (req, res) => {
    try {
      const intervals = Array.isArray(req.body?.intervals) ? req.body.intervals : undefined;
      const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols : undefined;
      const paceMs = Number.isFinite(Number(req.body?.paceMs)) ? Number(req.body.paceMs) : undefined;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const out = startFuturesBackfill({
        intervals,
        symbols,
        paceMs,
        brokerMeta: brokerConfig,
      });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start futures backfill.',
      });
    }
  });

  app.post('/api/futures/db/backfill/stop', requireOwner, (_req, res) => {
    res.status(200).json({ ok: true, status: stopFuturesBackfill() });
  });

  // Dedicated Futures Desk Analytics & Instrument Comparison APIs (Phase 2)
  app.post('/api/futures/db/rebuild', requireOwner, (req, res) => {
    try {
      const marginPctOverride = Number.isFinite(Number(req.body?.marginPct))
        ? Number(req.body.marginPct)
        : undefined;
      const slippageBpsPerSide = Number.isFinite(Number(req.body?.slippageBps))
        ? Number(req.body.slippageBps)
        : undefined;
      const stopLossPctOverride = Number.isFinite(Number(req.body?.stopLossPct))
        ? Number(req.body.stopLossPct)
        : undefined;
      const exitModeRaw = String(req.body?.exitMode ?? 'WHOLE_LOT_TRAIL').toUpperCase();
      const exitMode =
        exitModeRaw === 'SCALED_THIRDS' || exitModeRaw === 'HOLD_TO_3R'
          ? exitModeRaw
          : 'WHOLE_LOT_TRAIL';
      const beBufferPct = Number.isFinite(Number(req.body?.beBufferPct))
        ? Number(req.body.beBufferPct)
        : undefined;
      res.status(200).json(
        rebuildFuturesSignalsFromLocalDb({
          marginPctOverride,
          slippageBpsPerSide,
          stopLossPctOverride,
          exitMode,
          beBufferPct,
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to rebuild futures signals.',
      });
    }
  });

  app.get('/api/futures/desk', requireTier('PRO'), (req, res) => {
    try {
      const eng = String(req.query.engine ?? 'ALL').toUpperCase();
      const engine: FuturesEngineScope | 'ALL' =
        eng === 'ORB_STRIKE' || eng === 'MOMENTUM_FLOW' || eng === 'EDGE_APEX' ? eng : 'ALL';
      const statusRaw = String(req.query.status ?? 'ALL').toUpperCase();
      const status: 'ALL' | 'LIVE' | 'AWAITING_FUT_BARS' | 'OPEN_PENDING' =
        statusRaw === 'LIVE' || statusRaw === 'AWAITING_FUT_BARS' || statusRaw === 'OPEN_PENDING'
          ? statusRaw
          : 'ALL';
      const sessionCutoff = String(req.query.sessionCutoff ?? 'ALL').toUpperCase() === 'BEFORE_1415' ? 'BEFORE_1415' : 'ALL';
      const excludePending = String(req.query.excludePending ?? 'true').toLowerCase() !== 'false';
      const tfRaw = typeof req.query.timeframe === 'string' ? req.query.timeframe : 'ALL';
      const targetMode: FuturesTargetMode =
        String(req.query.targetMode ?? '').toUpperCase() === 'R_MULTIPLE' ? 'R_MULTIPLE' : 'PERCENT';
      const slRaw = Number(req.query.slPct);
      const slPct = Number.isFinite(slRaw) && slRaw > 0 ? slRaw : undefined;
      const targets =
        typeof req.query.targets === 'string' && req.query.targets.trim()
          ? parseFuturesTargetLadder(req.query.targets, normalizeJournalTimeframe(tfRaw))
          : undefined;
      const marginRaw = Number(req.query.marginPct);
      const marginPct = Number.isFinite(marginRaw) && marginRaw >= 5 ? marginRaw : undefined;
      const slipRaw = Number(req.query.slippageBps);
      const slippageBps = Number.isFinite(slipRaw) && slipRaw >= 0 ? slipRaw : undefined;
      const beBufRaw = Number(req.query.beBufferPct);
      const beBufferPct = Number.isFinite(beBufRaw) && beBufRaw >= 0 ? beBufRaw : undefined;
      const gradeFilter = typeof req.query.gradeFilter === 'string' ? req.query.gradeFilter : 'ALL';
      res.status(200).json(
        getFuturesDeskSnapshot({
          engine,
          timeframe: tfRaw,
          status,
          buildup: typeof req.query.buildup === 'string' ? req.query.buildup : 'ALL',
          basisRegime: (typeof req.query.basisRegime === 'string' ? req.query.basisRegime : 'ALL') as never,
          dteBucket: (typeof req.query.dteBucket === 'string' ? req.query.dteBucket : 'ALL') as never,
          sessionCutoff,
          excludePending,
          gradeFilter,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          targetMode,
          slPct,
          targets,
          marginPct,
          slippageBps,
          beBufferPct,
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load futures desk.',
      });
    }
  });

  app.get('/api/futures/journal', requireTier('PRO'), (req, res) => {
    try {
      const eng = String(req.query.engine ?? 'ALL').toUpperCase();
      const engine: FuturesEngineScope | 'ALL' =
        eng === 'ORB_STRIKE' || eng === 'MOMENTUM_FLOW' || eng === 'EDGE_APEX' ? eng : 'ALL';
      const sessionCutoff = String(req.query.sessionCutoff ?? 'ALL').toUpperCase() === 'BEFORE_1415' ? 'BEFORE_1415' : 'ALL';
      const excludePending = String(req.query.excludePending ?? 'true').toLowerCase() !== 'false';
      const gradeFilter = typeof req.query.gradeFilter === 'string' ? req.query.gradeFilter : 'ALL';
      const wRaw = typeof req.query.weightingMode === 'string' ? req.query.weightingMode : undefined;
      const slotRaw = Number(req.query.slotPct);
      const riskRaw = Number(req.query.riskPct);
      res.status(200).json(
        getFuturesQuantJournal({
          engine,
          timeframe: typeof req.query.timeframe === 'string' ? req.query.timeframe : 'ALL',
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          marginPct: Number.isFinite(Number(req.query.marginPct)) ? Number(req.query.marginPct) : undefined,
          slippageBps: Number.isFinite(Number(req.query.slippageBps)) ? Number(req.query.slippageBps) : undefined,
          sessionCutoff,
          excludePending,
          gradeFilter,
          weightingMode: wRaw as never,
          slotPct: Number.isFinite(slotRaw) && slotRaw > 0 ? slotRaw : undefined,
          riskPct: Number.isFinite(riskRaw) && riskRaw > 0 ? riskRaw : undefined,
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load futures quant journal.',
      });
    }
  });

  app.get('/api/theta/calm-zone', async (req, res) => {
    try {
      const ivByTicker = new Map<string, number>();
      try {
        const ivSnap = scanIvAndVrp({ minObs: 1 });
        for (const r of ivSnap.rows) {
          if (r.currentIvPct > 0) ivByTicker.set(r.ticker.toUpperCase(), r.currentIvPct);
        }
      } catch {
        // non-fatal
      }
      const bannedSymbols = new Set<string>();
      try {
        const ban = await fetchOfficialFnoBanList();
        for (const item of ban.inBan ?? []) bannedSymbols.add(String(item.symbol).toUpperCase());
      } catch {
        // non-fatal
      }
      const rfRaw = String(req.query.resultsFilter ?? 'ALL').toUpperCase();
      const resultsFilter =
        rfRaw === 'AFTER_EXPIRY' || rfRaw === 'BEFORE_EXPIRY' || rfRaw === 'NOT_ANNOUNCED' ? rfRaw : 'ALL';
      res.status(200).json(getCalmZoneSnapshot({ ivByTicker, bannedSymbols, resultsFilter }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to compute Calm Zone.' });
    }
  });

  app.get('/api/apex/confluence-gameplan', async (req, res) => {
    try {
      const bannedSymbols = new Set<string>();
      try {
        const ban = await fetchOfficialFnoBanList();
        for (const item of ban.inBan ?? []) bannedSymbols.add(String(item.symbol).toUpperCase());
      } catch {
        // non-fatal
      }
      const minScore = Number.isFinite(Number(req.query.minScore)) ? Number(req.query.minScore) : 4;
      res.status(200).json(getConfluenceAndGamePlanSnapshot({ minBullScore: minScore, bannedSymbols }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to compute Confluence & Game Plan.' });
    }
  });

  app.get('/api/apex/stock-verdict', async (req, res) => {
    try {
      const ticker = String(req.query.ticker ?? '').trim().toUpperCase();
      if (!ticker) return res.status(400).json({ ok: false, error: 'Missing ticker.' });
      const bannedSymbols = new Set<string>();
      try {
        const ban = await fetchOfficialFnoBanList();
        for (const item of ban.inBan ?? []) bannedSymbols.add(String(item.symbol).toUpperCase());
      } catch {
        // non-fatal
      }
      const payload = getStockVerdict(ticker, bannedSymbols);
      if (!payload) return res.status(404).json({ ok: false, error: `Insufficient daily history for ${ticker}.` });
      res.status(200).json(payload);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to compute stock verdict.' });
    }
  });

  app.get('/api/apex/stage2-time-machine', (req, res) => {
    try {
      const m = Number(req.query.lookbackMonths);
      res.status(200).json(getStage2TimeMachine({ lookbackMonths: Number.isFinite(m) ? m : 6 }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to compute Stage 2 Time Machine.' });
    }
  });

  app.get('/api/apex/option-replay/contracts', (req, res) => {
    try {
      const limit = Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 80;
      res.status(200).json({ ok: true, contracts: listReplayContracts({ limit }) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list replay contracts.' });
    }
  });

  app.get('/api/apex/option-replay/bars', (req, res) => {
    try {
      const contractKey = String(req.query.contractKey ?? '');
      if (!contractKey) return res.status(400).json({ ok: false, error: 'Missing contractKey.' });
      const dateIst = typeof req.query.dateIst === 'string' ? req.query.dateIst : undefined;
      res.status(200).json({ ok: true, bars: getReplayBars({ contractKey, dateIst }) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to load replay bars.' });
    }
  });

  app.get('/api/analytics/index-contribution', (req, res) => {
    try {
      const fromTimeIst = typeof req.query.fromTimeIst === 'string' ? req.query.fromTimeIst : undefined;
      res.status(200).json(getIndexContributionAndAdSnapshot({ fromTimeIst }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to compute index contribution.' });
    }
  });

  app.get('/api/analytics/pairs', (req, res) => {
    try {
      res.status(200).json(
        scanPairOpportunities({
          minCorr: Number.isFinite(Number(req.query.minCorr)) ? Number(req.query.minCorr) : undefined,
          minAbsZ: Number.isFinite(Number(req.query.minAbsZ)) ? Number(req.query.minAbsZ) : undefined,
          lookback: Number.isFinite(Number(req.query.lookback)) ? Number(req.query.lookback) : undefined,
        })
      );
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to scan pairs.' });
    }
  });

  app.get('/api/analytics/pairs/backtest', (req, res) => {
    try {
      const symA = String(req.query.symA ?? '').toUpperCase();
      const symB = String(req.query.symB ?? '').toUpperCase();
      if (!symA || !symB) return res.status(400).json({ ok: false, error: 'Missing symA/symB.' });
      const out = runPairBacktest({
        symA,
        symB,
        lookback: Number.isFinite(Number(req.query.lookback)) ? Number(req.query.lookback) : undefined,
        entrySd: Number.isFinite(Number(req.query.entrySd)) ? Number(req.query.entrySd) : undefined,
        exitSd: Number.isFinite(Number(req.query.exitSd)) ? Number(req.query.exitSd) : undefined,
        stopSd: Number.isFinite(Number(req.query.stopSd)) ? Number(req.query.stopSd) : undefined,
      });
      if (!out) return res.status(404).json({ ok: false, error: 'Insufficient overlapping history.' });
      res.status(200).json(out);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to backtest pair.' });
    }
  });

  app.get('/api/analytics/result-analysis', (req, res) => {
    try {
      const ticker = String(req.query.ticker ?? '').trim().toUpperCase();
      if (!ticker) return res.status(400).json({ ok: false, error: 'Missing ticker.' });
      const dates = typeof req.query.dates === 'string' && req.query.dates.trim()
        ? req.query.dates.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      res.status(200).json(getResultAndSeasonalityAnalysis(ticker, dates));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to analyze results.' });
    }
  });

  app.get('/api/futures/built-up-cycle', requireTier('PRO'), (req, res) => {
    try {
      const winRaw = Number(req.query.windowDays);
      const windowDays: 5 | 10 | 20 = winRaw === 5 || winRaw === 20 ? winRaw : 10;
      res.status(200).json(
        getBuiltUpCycleSnapshot({
          windowDays,
          sector: typeof req.query.sector === 'string' ? req.query.sector : 'ALL',
          onlyTrueBuildUp: req.query.onlyTrueBuildUp === 'true',
          onlyFlipped: req.query.onlyFlipped === 'true',
        })
      );
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to load Built-Up Cycle.' });
    }
  });

  app.get('/api/futures/radar', requireTier('PRO'), (req, res) => {
    try {
      const limit = Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 100;
      res.status(200).json(getFuturesBasisAndOiRadar({ limit }));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load futures basis & OI radar.',
      });
    }
  });

  app.get('/api/futures/compare-instruments', requireTier('PRO'), (req, res) => {
    try {
      const eng = String(req.query.engine ?? 'ALL').toUpperCase();
      const engine: FuturesEngineScope | 'ALL' =
        eng === 'ORB_STRIKE' || eng === 'MOMENTUM_FLOW' || eng === 'EDGE_APEX' ? eng : 'ALL';
      res.status(200).json(
        getInstrumentHeadToHead({
          engine,
          timeframe: typeof req.query.timeframe === 'string' ? req.query.timeframe : '15m',
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compare instruments.',
      });
    }
  });

  app.get('/api/hilega-milega/lifecycle/export-csv', (req, res) => {
    try {
      const db = getHmLifecycleDb();
      const tf = typeof req.query.timeframe === 'string' ? req.query.timeframe.trim() : 'ALL';
      const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ALL';
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
      const fnoOnly = String(req.query.fnoOnly ?? 'false').toLowerCase() === 'true';

      const where: string[] = [];
      const params: Array<string | number> = [];
      if (tf && tf !== 'ALL') {
        where.push('timeframe = ?');
        params.push(tf);
      }
      if (status === 'OPEN' || status === 'CLOSED') {
        where.push('status = ?');
        params.push(status);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
        where.push('entry_date_ist >= ?');
        params.push(dateFrom);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        where.push('entry_date_ist <= ?');
        params.push(dateTo);
      }
      if (fnoOnly) {
        where.push('is_fno = 1');
      }

      const sql = `SELECT * FROM hm_lifecycle_trades${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY entry_date_ist DESC, entry_time_ist DESC`;
      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

      const columns =
        rows.length > 0
          ? Object.keys(rows[0])
          : [
              'id', 'ticker', 'sector', 'timeframe', 'side', 'status',
              'entry_date_ist', 'entry_time_ist', 'exit_date_ist', 'exit_time_ist',
              'entry_spot_price', 'exit_spot_price', 'spot_exit_pct',
              'option_type', 'strike', 'expiry', 'entry_option_price', 'exit_option_price',
              'option_current_gain_pct', 'option_exit_gain_pct', 'peak_option_gain_pct',
              'conviction_tier', 'altron_confluence', 'entry_stars',
            ];

      const csvEscape = (v: unknown): string => {
        if (v === null || v === undefined) return '';
        const s = String(v);
        if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      const lines = [columns.join(',')];
      for (const r of rows) {
        lines.push(columns.map((c) => csvEscape(r[c])).join(','));
      }
      const dateTag = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
      const filename = `vectoredge_all_trades_${dateTag}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Row-Count', String(rows.length));
      res.status(200).send(lines.join('\r\n'));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to export trades CSV.',
      });
    }
  });

  app.post('/api/hilega-milega/lifecycle/enrich-intel', (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const oiMap =
        req.body?.oiMap && typeof req.body.oiMap === 'object' ? req.body.oiMap : undefined;
      const overwrite = Boolean(req.body?.overwrite);
      const out = enrichLifecycleTradesWithLocalIntel({
        stocks: dataset.stocks ?? [],
        oiMap,
        overwrite,
      });
      res.status(200).json({ ok: true, ...out });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to enrich lifecycle intel.',
      });
    }
  });

  app.post('/api/hilega-milega/lifecycle/refresh', async (req, res) => {
    try {
      const bf = getClosedOptionBackfillStatus();
      if (bf.running && !req.body?.force) {
        return res.status(200).json({
          ok: true,
          skipped: true,
          message: `Skipped manual refresh while Auto-Backfill is running (${bf.processed}/${bf.totalPending}) to protect broker quota.`,
        });
      }
      const timeframe =
        typeof req.body?.timeframe === 'string' && req.body.timeframe.trim()
          ? req.body.timeframe.trim()
          : 'ALL';
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const stats = await refreshOpenHmLifecycleMarks({
        timeframe,
        recomputePeaks: Boolean(req.body?.recomputePeaks),
        brokerMeta: brokerConfig,
      });
      const report = getHmLifecycleReport({
        timeframe,
        status: 'ALL',
        limit: 1000,
      });
      res.status(200).json({ ok: true, stats, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to refresh lifecycle option marks.',
      });
    }
  });

  app.post('/api/hilega-milega/lifecycle/replay', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const timeframe =
        typeof req.body?.timeframe === 'string' && req.body.timeframe.trim()
          ? req.body.timeframe.trim()
          : '15m';
      const universe = normalizeHilegaUniverse(req.body?.universe || 'NIFTY50');
      const mode = normalizeHilegaMode(req.body?.mode || 'STATE_MACHINE');
      const lookbackDays = Number(req.body?.lookbackDays);
      const minStars = Number(req.body?.minStars);
      const rawSyncMode =
        typeof req.body?.optionSyncMode === 'string'
          ? req.body.optionSyncMode.trim().toUpperCase()
          : 'OPEN_ONLY';
      const optionSyncMode = (
        ['NONE', 'OPEN_ONLY', 'TOP_25', 'ALL'].includes(rawSyncMode)
          ? rawSyncMode
          : 'OPEN_ONLY'
      ) as 'NONE' | 'OPEN_ONLY' | 'TOP_25' | 'ALL';
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      const { stocks: pool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: universe === 'CUSTOM' ? 'NIFTY50' : universe,
        brokerMeta: brokerConfig,
      });
      const stats = await replayHmLifecycleSignals({
        stocks: pool,
        universe: universe === 'CUSTOM' ? 'NIFTY50' : universe,
        timeframe,
        lookbackDays: Number.isFinite(lookbackDays) && lookbackDays > 0 ? lookbackDays : undefined,
        mode,
        minStars: Number.isFinite(minStars) ? minStars : 4,
        optionSyncMode,
        brokerMeta: brokerConfig,
        allStocks: dataset.stocks,
      });
      const report = getHmLifecycleReport({
        timeframe: stats.timeframe,
        status: 'ALL',
        source: 'REPLAY',
        limit: 1000,
      });
      res.status(200).json({ ok: true, stats, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to replay historical signals.',
      });
    }
  });

  app.post('/api/hilega-milega/telegram-alert', async (req, res) => {
    try {
      const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 12) : [];
      if (rows.length === 0) {
        return res.status(400).json({ ok: false, error: 'No Hilega-Milega setups provided.' });
      }
      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const styleLabel = esc(String(req.body?.style ?? 'SWING'));
      const modeLabel = esc(String(req.body?.mode ?? 'STATE_MACHINE'));
      const lines = rows.map((r: Record<string, unknown>) => {
        const ticker = esc(String(r.ticker ?? ''));
        const signal = esc(String(r.signal ?? ''));
        const side = inferSideFromSignal(String(r.signal ?? ''));
        const stars = Number((r.sevenStar as Record<string, unknown> | undefined)?.finalStars ?? Math.min(7, Math.round(Number(r.score ?? 0) / 14)));
        const price = Number(r.entryPrice ?? r.cmp ?? 0).toFixed(2);
        const sl = Number(r.stopLoss ?? 0).toFixed(2);
        return `• <b>${ticker}</b> [${side} · ${stars}★] — ${signal} @ ₹${price} (SL ₹${sl})`;
      });
      const html = [
        `<b>🎯 Hilega-Milega Desk Alert (${styleLabel} · ${modeLabel})</b>`,
        ...lines,
        `<i>Sent from ${BRAND.name}</i>`,
      ].join('\n');
      const sentCount = await telegramBotService.broadcastToClients(html);
      res.status(200).json({ ok: true, sentCount });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to broadcast HM Telegram alert.',
      });
    }
  });

  app.get('/api/macro/cycle', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const forceRefresh = req.query.refresh === '1';
      const snapshot = await getMacroCycleSnapshot({
        tape: dataset.tape ?? [],
        forceRefresh,
      });
      res.status(200).json({ ok: true, snapshot });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load macro cycle snapshot.',
      });
    }
  });

  app.post('/api/valuation/percentiles', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const rawTickers = Array.isArray(req.body?.tickers)
        ? req.body.tickers.map((t: unknown) => String(t).trim().toUpperCase()).filter(Boolean)
        : [];
      const tickers = rawTickers.length > 0 ? rawTickers.slice(0, 60) : dataset.stocks.slice(0, 20).map((s) => s.ticker.toUpperCase());
      const stocksByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));

      // Persist live snapshot for the current month without blocking on full universe backfill
      recordLiveValuationSnapshots(
        tickers.map((t: string) => stocksByTicker.get(t)).filter((s: unknown): s is NonNullable<typeof dataset.stocks[number]> => Boolean(s))
      );

      const [percentiles, macro] = await Promise.all([
        getOrBackfillValuationPercentiles({
          tickers,
          stocksByTicker,
          forceRefresh,
        }),
        getMacroCycleSnapshot({ tape: dataset.tape ?? [] }),
      ]);

      const beerByTicker: Record<string, number | null> = {};
      for (const t of tickers) {
        const st = stocksByTicker.get(t);
        const ey = st && st.earningsYieldPct > 0 ? st.earningsYieldPct : st && st.trailingPe > 0 ? (1 / st.trailingPe) * 100 : null;
        beerByTicker[t] = computeBeerRatio(macro.india10yYieldPct, ey);
      }

      res.status(200).json({ ok: true, percentiles, beerByTicker, macro });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compute real valuation percentiles.',
      });
    }
  });

  app.post('/api/hilega-milega/execute', async (req, res) => {
    try {
      const mode = req.body?.mode === 'LIVE_BROKER' ? 'LIVE_BROKER' : 'PAPER';
      const timeframe = String(req.body?.timeframe ?? '1d');
      const productType = timeframe === '15m' ? 'INTRADAY' : 'CNC';
      const candidates = Array.isArray(req.body?.candidates) ? req.body.candidates.slice(0, 12) : [];
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;

      if (mode === 'LIVE_BROKER') {
        const brokerId = String(brokerConfig?.brokerId ?? '').toUpperCase();
        const accessToken = String(brokerConfig?.accessToken ?? '').trim();
        if ((brokerId !== 'UPSTOX' && brokerId !== 'FYERS') || !accessToken) {
          return res.status(401).json({
            ok: false,
            error:
              brokerId === 'FIVEPAISA'
                ? '5paisa is enabled for Market Data API only (read-only). Connect Upstox or Fyers for LIVE_BROKER Hilega-Milega execution.'
                : 'Connected Upstox or Fyers credentials required for LIVE_BROKER Hilega-Milega execution.',
          });
        }
        setRuntimeBrokerSession({
          brokerId: brokerId as 'UPSTOX' | 'FYERS',
          apiKey: String(brokerConfig?.apiKey ?? '').trim(),
          accessToken,
          clientId: String(brokerConfig?.clientId ?? '').trim(),
        });
      }

      const riskCfg = getAlgoRiskConfig();
      const istDate = getIstTimestamp().slice(0, 10);
      const dataset = getOrCreateDataset();
      const stockByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));
      const regime = evaluateMarketRegimeGovernor({
        stocks: dataset.stocks.slice(0, 510),
        tape: dataset.tape ?? [],
      });
      const throttleRules = computeAttributionThrottleRules(
        computeTradeAttributionReport(listManagedTrades())
      );

      const processed: Array<{
        ticker: string;
        side: 'BUY' | 'SELL';
        qty: number;
        status: string;
        reason: string;
        orderId?: string;
      }> = [];

      for (const c of candidates) {
        const ticker = String(c?.ticker ?? '').trim().toUpperCase();
        const entry = Number(c?.entryPrice ?? c?.cmp ?? 0);
        const stopLoss = Number(c?.stopLoss ?? 0);
        if (!ticker || !Number.isFinite(entry) || entry <= 0 || !Number.isFinite(stopLoss) || stopLoss <= 0) {
          continue;
        }
        const side: 'BUY' | 'SELL' = c?.side === 'SHORT' || c?.side === 'SELL' ? 'SELL' : 'BUY';
        const tradeSide: 'LONG' | 'SHORT' = side === 'SELL' ? 'SHORT' : 'LONG';
        const stockObj = stockByTicker.get(ticker);
        const eventPead = stockObj
          ? evaluateEventGuardAndPead({
              stock: stockObj,
              calendars: dataset.calendars ?? [],
              disclosures: dataset.reg30Disclosures ?? [],
              news: dataset.news ?? [],
            })
          : null;
        const throttleMatch = matchTradeThrottleRules({
          rules: throttleRules,
          side: tradeSide,
        });

        let oiWall: OiWallAssessment | null = null;
        if (riskCfg.enforceOiWallFilter && brokerConfig?.accessToken && assertAllowedIndexOiSymbol(ticker) !== null) {
          try {
            const chain = await fetchLiveOptionChainAndExpiries({
              dataset,
              symbol: ticker,
              brokerConfig,
            });
            if (chain.sourceMode === 'BROKER_LIVE') {
              oiWall = evaluateOptionChainOiWall({
                symbol: ticker,
                side: tradeSide,
                spotPrice: chain.spotPrice,
                rows: chain.rows,
              });
            }
          } catch {
            // Non-fatal
          }
        }

        const scaledRiskInr = Math.max(
          500,
          Math.round(
            riskCfg.maxRiskPerTradeInr *
              Math.max(0.25, regime.riskScale) *
              (eventPead?.isPeadLeader ? 1.2 : 1.0) *
              (throttleMatch.riskScale > 0 ? throttleMatch.riskScale : 1)
          )
        );
        const qty = computeRiskBasedQty({
          entryPrice: entry,
          initialSl: stopLoss,
          maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
          maxRiskPerTradeInr: scaledRiskInr,
        });
        const idemKey = `HM::${mode}::${timeframe}::${istDate}::${ticker}::${side}`;

        const recordTrade = () => {
          createManagedTrade({
            ticker,
            mode,
            productType,
            side: tradeSide,
            qty,
            entryPrice: entry,
            initialSl: stopLoss,
            stopSource: 'BREAKOUT_CANDLES',
            tp1: { price: Number((entry * (tradeSide === 'LONG' ? 1.03 : 0.97)).toFixed(2)), label: 'HM +3% / EMA20 Trail', score: 2 },
            tp2: { price: Number((entry * (tradeSide === 'LONG' ? 1.06 : 0.94)).toFixed(2)), label: 'HM +6% Swing', score: 3 },
            technoFundaScore: stockObj?.vgmScore,
          });
        };

        if (mode === 'PAPER') {
          const openHmCount = listManagedTrades().filter((t) => t.status !== 'CLOSED').length;
          const gate = evaluatePreTradeRiskGate(
            {
              symbol: ticker,
              side,
              qty,
              orderType: 'MARKET',
              productType,
              stopLossPrice: stopLoss,
              strategyId: `HILEGA_MILEGA_${timeframe.toUpperCase()}`,
              idempotencyKey: idemKey,
            },
            {
              estimatedPrice: entry,
              openPositionsCount: openHmCount,
              regime,
              eventPead,
              oiWall,
              attributionThrottle: throttleMatch,
            }
          );
          const reason = gate.allowed
            ? `Hilega-Milega (${timeframe}) Paper filled @ ₹${entry.toFixed(2)} · SL ₹${stopLoss.toFixed(2)} (20 EMA / Candle Low)`
            : gate.reason;
          appendAlgoAudit({
            symbol: ticker,
            side,
            qty,
            productType,
            strategyId: `HILEGA_MILEGA_${timeframe.toUpperCase()}`,
            gateStatus: gate.allowed ? 'FILLED' : 'BLOCKED',
            reason,
            broker: 'PAPER_DESK',
          });
          if (gate.allowed) recordTrade();
          processed.push({
            ticker,
            side,
            qty,
            status: gate.allowed ? 'PAPER_FILLED' : 'BLOCKED',
            reason,
          });
        } else {
          const result = await routeAlgoOrder(
            {
              brokerId: String(brokerConfig.brokerId).toUpperCase() as 'UPSTOX' | 'FYERS' | 'FIVEPAISA',
              apiKey: String(brokerConfig.apiKey ?? '').trim(),
              accessToken: String(brokerConfig.accessToken ?? '').trim(),
              clientId: String(brokerConfig.clientId ?? '').trim(),
            },
            {
              symbol: ticker,
              side,
              qty,
              orderType: 'MARKET',
              productType,
              stopLossPrice: stopLoss,
              strategyId: `HILEGA_MILEGA_${timeframe.toUpperCase()}`,
              idempotencyKey: idemKey,
            },
            {
              estimatedPrice: entry,
              regime,
              eventPead,
              oiWall,
              attributionThrottle: throttleMatch,
            }
          );
          if (result.ok) recordTrade();
          processed.push({
            ticker,
            side,
            qty,
            status: result.status,
            reason: result.message,
            orderId: result.orderId,
          });
        }
      }

      return res.status(200).json({
        ok: true,
        mode,
        processed,
        trades: listManagedTrades(),
        auditLog: getAlgoAuditLog(),
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Hilega-Milega execution failed.',
      });
    }
  });


  const handleIndexSnapshot = async (req: express.Request, res: express.Response) => {
    try {
      const symbol = assertAllowedIndexOiSymbol(req.body?.symbol ?? 'NIFTY');
      if (!symbol) {
        return res.status(400).json({
          ok: false,
          error: 'Index OI Trading System is strictly restricted to NIFTY and SENSEX only.',
        });
      }
      const dataset = getOrCreateDataset();
      const horizon = req.body?.horizon === 'SWING' ? 'SWING' : 'INTRADAY';
      const lots = Math.max(1, Math.min(20, Math.round(Number(req.body?.lots ?? 1) || 1)));
      const hilegaMode = normalizeHilegaMode(req.body?.hilegaMode);
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : null;

      const result = await getNiftyIndexDeskSnapshot({
        dataset,
        symbol,
        horizon,
        lots,
        hilegaMode,
        brokerConfig,
        forceRefresh,
      });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Index OI snapshot failed.',
      });
    }
  };
  app.post('/api/nifty-desk/snapshot', handleIndexSnapshot);
  app.post('/api/index-desk/snapshot', handleIndexSnapshot);

  const handleIndexBacktest = async (req: express.Request, res: express.Response) => {
    try {
      const symbol = assertAllowedIndexOiSymbol(req.body?.symbol ?? 'NIFTY');
      if (!symbol) {
        return res.status(400).json({
          ok: false,
          error: 'Index OI Backtester is strictly restricted to NIFTY and SENSEX only.',
        });
      }
      const rawTf = String(req.body?.timeframe ?? '15m');
      const timeframe = rawTf === '1h' || rawTf === '1d' ? rawTf : '15m';
      const mode = req.body?.mode === 'DIRECTIONAL_ONLY' ? 'DIRECTIONAL_ONLY' : 'REGIME_ADAPTIVE';
      const vehicle = req.body?.vehicle === 'FUTURES' ? 'FUTURES' : 'ATM_OPTION_PROXY';
      const hilegaMode = normalizeHilegaMode(req.body?.hilegaMode);
      const lots = Math.max(1, Math.min(20, Math.round(Number(req.body?.lots ?? 1) || 1)));
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : null;

      const result = await runNiftyIndexBacktestService({
        symbol,
        timeframe,
        mode,
        vehicle,
        hilegaMode,
        lots,
        brokerConfig,
      });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Index OI backtest failed.',
      });
    }
  };
  app.post('/api/nifty-desk/backtest', handleIndexBacktest);
  app.post('/api/index-desk/backtest', handleIndexBacktest);

  const handleIndexExecute = async (req: express.Request, res: express.Response) => {
    try {
      const symbol = assertAllowedIndexOiSymbol(req.body?.symbol ?? 'NIFTY');
      if (!symbol) {
        return res.status(400).json({
          ok: false,
          error: 'Index OI Execution is strictly restricted to NIFTY and SENSEX only.',
        });
      }
      const executionMode = req.body?.mode === 'LIVE_BROKER' ? 'LIVE_EXECUTION' : 'PAPER';
      const playbook = String(req.body?.playbook ?? 'TREND_BULL');
      const vehicleLabel = String(req.body?.vehicleLabel ?? `${symbol} Playbook`);
      const side: 'LONG' | 'SHORT' | 'NEUTRAL' =
        req.body?.side === 'SHORT' ? 'SHORT' : req.body?.side === 'LONG' ? 'LONG' : 'NEUTRAL';
      const spotPrice = Number(req.body?.spotPrice ?? 0);
      const stopLoss = Number(req.body?.stopLoss ?? 0);
      const tp1 = Number(req.body?.tp1 ?? 0);
      const tp2 = Number(req.body?.tp2 ?? 0);
      const legs = Array.isArray(req.body?.legs) ? req.body.legs : [];
      const defaultLotSize = symbol === 'SENSEX' ? 20 : 75;
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? { ...req.body.brokerConfig, executionMode }
          : { brokerId: 'ZERODHA', executionMode };

      if (legs.length === 0) {
        return res.status(400).json({ ok: false, error: `No ${symbol} playbook legs to execute.` });
      }

      const dataset = getOrCreateDataset();
      const regime = evaluateMarketRegimeGovernor({
        stocks: dataset.stocks.slice(0, 510),
        tape: dataset.tape ?? [],
      });
      const firstLeg = legs[0];
      const qty = Math.max(1, Math.round((Number(firstLeg?.lots) || 1) * (Number(firstLeg?.lotSize) || defaultLotSize)));
      const istDate = getIstTimestamp().slice(0, 10);
      const gateSide: 'BUY' | 'SELL' = side === 'SHORT' ? 'SELL' : 'BUY';
      const effectiveSl = stopLoss > 0 ? stopLoss : spotPrice * (gateSide === 'SELL' ? 1.008 : 0.992);

      const gate = evaluatePreTradeRiskGate(
        {
          symbol,
          side: gateSide,
          qty,
          orderType: 'MARKET',
          productType: 'INTRADAY',
          stopLossPrice: effectiveSl,
          strategyId: `${symbol}_DESK_${playbook}`,
          idempotencyKey: `${symbol}_DESK::${executionMode}::${istDate}::${playbook}::${Date.now()}`,
          bypassMarketHours: true,
        },
        {
          estimatedPrice: spotPrice > 0 ? spotPrice : Number(firstLeg?.estimatedPrice ?? 150),
          regime,
          oiWall: null,
          attributionThrottle: null,
        }
      );

      if (!gate.allowed) {
        appendAlgoAudit({
          symbol,
          side: gateSide,
          qty,
          productType: 'INTRADAY',
          strategyId: `${symbol}_DESK_${playbook}`,
          gateStatus: 'BLOCKED',
          reason: gate.reason,
          broker: executionMode === 'PAPER' ? 'PAPER_DESK' : String(brokerConfig.brokerId ?? 'BROKER'),
        });
        return res.status(200).json({ ok: false, blocked: true, error: gate.reason });
      }

      const basketRes = await executeFnoBasketOrder({
        symbol,
        strategyName: `${symbol} Desk · ${vehicleLabel}`,
        legs: legs.map((l: Record<string, unknown>, idx: number) => ({
          legId: String(l.legId ?? `${symbol.toLowerCase()}_leg_${idx + 1}`),
          side: l.side === 'SELL' ? 'SELL' : 'BUY',
          instrument: l.instrument === 'PE' ? 'PE' : l.instrument === 'FUT' ? 'FUT' : 'CE',
          strike: typeof l.strike === 'number' ? l.strike : undefined,
          expiryDate: String(l.expiryDate ?? ''),
          lots: Math.max(1, Math.round(Number(l.lots ?? 1))),
          lotSize: Math.max(1, Math.round(Number(l.lotSize ?? defaultLotSize))),
          estimatedPrice: Math.max(0.5, Number(l.estimatedPrice ?? 100)),
        })),
        brokerConfig,
      });

      appendAlgoAudit({
        symbol,
        side: gateSide,
        qty,
        productType: 'INTRADAY',
        strategyId: `${symbol}_DESK_${playbook}`,
        gateStatus: basketRes.success ? 'FILLED' : 'FAILED',
        reason: basketRes.message,
        broker: executionMode === 'PAPER' ? 'PAPER_DESK' : basketRes.brokerId,
      });

      if (basketRes.success && spotPrice > 0 && side !== 'NEUTRAL') {
        createManagedTrade({
          ticker: symbol,
          mode: executionMode === 'PAPER' ? 'PAPER' : 'LIVE_BROKER',
          productType: 'INTRADAY',
          side,
          qty,
          entryPrice: spotPrice,
          initialSl: effectiveSl,
          stopSource: 'SNIPER_LINE',
          tp1: tp1 > 0 ? { price: tp1, label: `${symbol} T1`, score: 2 } : null,
          tp2: tp2 > 0 ? { price: tp2, label: `${symbol} T2`, score: 3 } : null,
        });
      }

      return res.status(200).json({
        ok: basketRes.success,
        ...basketRes,
        trades: listManagedTrades(),
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Index OI execution failed.',
      });
    }
  };
  app.post('/api/nifty-desk/execute', handleIndexExecute);
  app.post('/api/index-desk/execute', handleIndexExecute);


  app.get('/api/algo/trades', async (_req, res) => {
    const dataset = getOrCreateDataset();
    await refreshOpenOptionTradePrices(listManagedTrades(), dataset);
    const byTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s.cmp]));
    const niftyTape = (dataset.tape ?? []).find((t) => /^(NIFTY|NIFTY 50|\^NSEI)$/i.test(t.symbol.trim()));
    const sensexTape = (dataset.tape ?? []).find((t) => /^(SENSEX|BSE SENSEX|\^BSESN)$/i.test(t.symbol.trim()));
    if (niftyTape && niftyTape.lastValue > 0) byTicker.set('NIFTY', niftyTape.lastValue);
    if (sensexTape && sensexTape.lastValue > 0) byTicker.set('SENSEX', sensexTape.lastValue);
    const trades = syncManagedTradesWithMarket(
      (ticker) => resolveManagedTradePrice(ticker, dataset, byTicker),
      getAlgoRiskConfig().autoPromoteBtst
    );
    res.json({ ok: true, trades });
  });

  app.post('/api/altron/orb-option-telemetry', async (req, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const bc = req.body?.brokerConfig;
      const runtime = getRuntimeBrokerSession();
      const brokerMeta =
        bc?.accessToken && String(bc.accessToken).trim().length > 0
          ? {
              brokerId: String(bc.brokerId ?? '').toUpperCase(),
              apiKey: String(bc.apiKey ?? '').trim(),
              accessToken: String(bc.accessToken ?? '').trim(),
              clientId: String(bc.clientId ?? '').trim(),
            }
          : runtime
          ? {
              brokerId: runtime.brokerId,
              apiKey: runtime.apiKey,
              accessToken: runtime.accessToken,
            }
          : undefined;
      const { telemetry, diagnostics } = await fetchOrbOptionTelemetryBatch({ items, brokerMeta });
      // Passively persist authentic live telemetry into SQLite DB (non-blocking)
      if (Object.keys(telemetry).length > 0) {
        void recordLiveTelemetryToDb({
          telemetry,
          dataset: getOrCreateDataset(),
          itemsMeta: items,
        }).catch(() => {});
      }
      return res.json({
        ok: true,
        telemetry,
        diagnostics,
        hasLiveBroker: diagnostics.hasLiveBroker,
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        telemetry: {},
        error: err instanceof Error ? err.message : 'Option telemetry failed.',
      });
    }
  });

  // ── Historical Expiry Daily Stats (SQLite DB) Endpoints ────────────────────
  app.get('/api/altron/history/series', requireTier('PRO'), async (_req, res) => {
    try {
      const db = getAltronOptionStatsDb();
      const activeCycle = await resolveActiveStockExpiryCycle();
      db.upsertExpirySeries({
        seriesId: activeCycle.seriesId,
        expiryDateIst: activeCycle.expiryDateIst,
        prevExpiryDateIst: activeCycle.prevExpiryDateIst,
        firstTradingDayIst: activeCycle.firstTradingDayIst,
      });
      res.json({
        ok: true,
        activeCycle,
        series: db.listExpirySeries(),
        backfill: getBackfillStatusSnapshot(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load expiry series.',
      });
    }
  });

  app.get('/api/altron/history/daily', requireTier('PRO'), async (req, res) => {
    try {
      const db = getAltronOptionStatsDb();
      const activeCycle = await resolveActiveStockExpiryCycle();
      const seriesId = String(req.query?.seriesId || activeCycle.seriesId);
      const minStars = Number(req.query?.minStars ?? 0) || 0;
      const rawSide = String(req.query?.side ?? 'ALL').toUpperCase();
      const side: 'ALL' | 'LONG' | 'SHORT' =
        rawSide === 'LONG' ? 'LONG' : rawSide === 'SHORT' ? 'SHORT' : 'ALL';
      const sector = String(req.query?.sector ?? 'ALL');
      const activeSideOnly = req.query?.activeSideOnly === '1' || req.query?.activeSideOnly === 'true';
      const t1 = Math.max(1, Number(req.query?.t1 ?? 10) || 10);
      const t2 = Math.max(t1, Number(req.query?.t2 ?? 20) || 20);
      const t3 = Math.max(t2, Number(req.query?.t3 ?? 30) || 30);

      const summary = db.queryDynamicDailySummaries({
        seriesId,
        minStars,
        side,
        sector,
        activeSideOnly,
        thresholds: [t1, t2, t3],
      });
      res.json({
        ok: true,
        seriesId,
        ...summary,
        jobs: db.getBackfillJobs(seriesId),
        backfill: getBackfillStatusSnapshot(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load daily stats.',
      });
    }
  });

  app.get('/api/altron/history/signals', requireTier('PRO'), async (req, res) => {
    try {
      const db = getAltronOptionStatsDb();
      const activeCycle = await resolveActiveStockExpiryCycle();
      const seriesId = String(req.query?.seriesId || activeCycle.seriesId);
      const dateIst = req.query?.dateIst ? String(req.query.dateIst) : undefined;
      const ticker = req.query?.ticker ? String(req.query.ticker) : undefined;
      const minStars = Number(req.query?.minStars ?? 0) || 0;
      const rawSide = String(req.query?.side ?? 'ALL').toUpperCase();
      const side: 'ALL' | 'LONG' | 'SHORT' =
        rawSide === 'LONG' ? 'LONG' : rawSide === 'SHORT' ? 'SHORT' : 'ALL';
      const sector = req.query?.sector ? String(req.query.sector) : undefined;
      const activeSideOnly = req.query?.activeSideOnly === '1' || req.query?.activeSideOnly === 'true';
      const rows = db.queryDailySignals({
        seriesId,
        dateIst,
        ticker,
        minStars,
        side,
        sector,
        activeSideOnly,
        limit: 1000,
      });
      const futMap = enrichTradesWithNearFutures(
        rows.map((r, i) => {
          const hhmm = (r.secondCloseTimeIst || '09:45').slice(0, 5);
          const tsMs = r.secondCloseTsMs ?? Date.parse(`${r.tradeDateIst}T${hhmm}:00+05:30`);
          return {
            id: `${i}_${r.ticker}_${r.tradeDateIst}`,
            ticker: r.ticker,
            timeframe: '15m',
            side: r.orbSide === 'SHORT' ? 'SHORT' : 'LONG',
            status: 'CLOSED',
            entryDateIst: r.tradeDateIst,
            entryTimestampMs: Number.isFinite(tsMs) ? tsMs : 0,
            isFnoEligible: true,
          };
        })
      );
      res.json({
        ok: true,
        seriesId,
        rows: rows.map((r, i) => {
          const f = futMap.get(`${i}_${r.ticker}_${r.tradeDateIst}`);
          return f ? { ...r, futures: f } : r;
        }),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load daily signals.',
      });
    }
  });

  app.post('/api/altron/history/backfill', requireOwner, async (req, res) => {
    try {
      const bc = req.body?.brokerConfig;
      const runtime = getRuntimeBrokerSession();
      const brokerMeta =
        bc?.accessToken && String(bc.accessToken).trim().length > 0
          ? {
              brokerId: String(bc.brokerId ?? '').toUpperCase(),
              apiKey: String(bc.apiKey ?? '').trim(),
              accessToken: String(bc.accessToken ?? '').trim(),
              clientId: String(bc.clientId ?? '').trim(),
            }
          : runtime
          ? {
              brokerId: runtime.brokerId,
              apiKey: runtime.apiKey,
              accessToken: runtime.accessToken,
            }
          : undefined;
      if (!brokerMeta?.accessToken) {
        return res.status(401).json({
          ok: false,
          error: 'Connected Upstox/Fyers/Dhan broker credentials required for historical option backfill.',
        });
      }
      const status = await startExpiryHistoricalBackfill({
        dataset: getOrCreateDataset(),
        brokerMeta,
        forceRefresh: Boolean(req.body?.forceRefresh),
        maxTickers:
          typeof req.body?.maxTickers === 'number' ? req.body.maxTickers : undefined,
      });
      res.json({ ok: true, backfill: status });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to start backfill.',
      });
    }
  });

  app.get('/api/altron/history/backfill/status', (_req, res) => {
    res.json({ ok: true, backfill: getBackfillStatusSnapshot() });
  });

  app.get('/api/altron/history/export.csv', requireTier('STARTER'), async (req: EntitledRequest, res) => {
    try {
      const db = getAltronOptionStatsDb();
      const activeCycle = await resolveActiveStockExpiryCycle();
      const seriesId = String(req.query?.seriesId || activeCycle.seriesId);
      const rawCsv = db.exportSeriesSignalsToCsv(seriesId);
      const wmUid = (req.entitlement?.uid ?? req.ownerIdentity?.email ?? 'subscriber').slice(0, 16);
      const csv = `${rawCsv}\n# VectorEdge Licensed Export | tenant=${wmUid} | ts=${new Date().toISOString()} | Non-redistributable\n`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="altron-expiry-stats-${seriesId}.csv"`
      );
      res.send(csv);
    } catch (err) {
      res.status(500).send(err instanceof Error ? err.message : 'CSV export failed.');
    }
  });

  app.get('/api/algo/paper-analytics', async (req, res) => {
    const dataset = getOrCreateDataset();
    await refreshOpenOptionTradePrices(listManagedTrades(), dataset);
    const byTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s.cmp]));
    const trades = syncManagedTradesWithMarket(
      (ticker) => resolveManagedTradePrice(ticker, dataset, byTicker),
      getAlgoRiskConfig().autoPromoteBtst
    );
    const rawMode = String(req.query?.mode ?? 'PAPER').toUpperCase();
    const mode: 'PAPER' | 'LIVE_BROKER' | 'ALL' =
      rawMode === 'LIVE_BROKER' ? 'LIVE_BROKER' : rawMode === 'ALL' ? 'ALL' : 'PAPER';
    res.json({ ok: true, ...computePaperTradeAnalytics(trades, { mode }) });
  });

  app.get('/api/algo/paper-trades/export.csv', (req, res) => {
    const rawMode = String(req.query?.mode ?? 'PAPER').toUpperCase();
    const mode: 'PAPER' | 'LIVE_BROKER' | 'ALL' =
      rawMode === 'LIVE_BROKER' ? 'LIVE_BROKER' : rawMode === 'ALL' ? 'ALL' : 'PAPER';
    const analytics = computePaperTradeAnalytics(listManagedTrades(), { mode });
    const csv = paperTradesToCsv(analytics.trades);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="paper-trade-log.csv"');
    res.send(csv);
  });

  app.get('/api/algo/intelligence', (_req, res) => {
    const dataset = getOrCreateDataset();
    const universe = dataset.stocks.slice(0, 510);
    const regime = evaluateMarketRegimeGovernor({
      stocks: universe,
      tape: dataset.tape ?? [],
    });
    const attribution = computeTradeAttributionReport(listManagedTrades());
    const throttleRules = computeAttributionThrottleRules(attribution);
    const peadLeaders: Array<{ ticker: string; peadReason: string }> = [];
    const eventBlockedTickers: Array<{ ticker: string; reason: string }> = [];
    const smartMoneyAll: SmartMoneyAccumulationSnapshot[] = [];

    for (const s of universe) {
      const ev = evaluateEventGuardAndPead({
        stock: s,
        calendars: dataset.calendars ?? [],
        disclosures: dataset.reg30Disclosures ?? [],
        news: dataset.news ?? [],
      });
      if (ev.isPeadLeader && ev.peadReason) {
        peadLeaders.push({ ticker: s.ticker, peadReason: ev.peadReason });
      }
      if (ev.eventBlocked && ev.eventBlockReason) {
        eventBlockedTickers.push({ ticker: s.ticker, reason: ev.eventBlockReason });
      }
      const sm = evaluateSmartMoneyAccumulation({
        stock: s,
        mfOwnership: dataset.stockMfOwnership?.[s.ticker.toUpperCase()] ?? null,
      });
      if (sm.score >= 55) {
        smartMoneyAll.push(sm);
      }
    }

    smartMoneyAll.sort((a, b) => b.score - a.score);

    res.json({
      ok: true,
      regime,
      attribution,
      throttleRules,
      peadLeaders: peadLeaders.slice(0, 20),
      eventBlockedTickers: eventBlockedTickers.slice(0, 20),
      smartMoneyLeaders: smartMoneyAll.slice(0, 20),
    });
  });

  app.post('/api/algo/oi-wall-check', async (req, res) => {
    try {
      const dataset = getOrCreateDataset();
      const symbol = String(req.body?.symbol ?? '').trim().toUpperCase();
      const side = req.body?.side === 'SHORT' ? 'SHORT' : 'LONG';
      const brokerConfig =
        req.body?.brokerConfig && typeof req.body.brokerConfig === 'object'
          ? req.body.brokerConfig
          : undefined;
      if (!symbol) {
        return res.status(400).json({ ok: false, error: 'Symbol is required.' });
      }
      const payload = await fetchLiveOptionChainAndExpiries({
        dataset,
        symbol,
        brokerConfig,
      });
      if (payload.sourceMode !== 'BROKER_LIVE') {
        return res.status(200).json({
          ok: false,
          symbol,
          message: 'Connect Upstox/Fyers in Broker Settings for live Option-Chain OI Wall checks.',
        });
      }
      if (brokerConfig?.brokerId && brokerConfig?.accessToken) {
        setRuntimeBrokerSession({
          brokerId: String(brokerConfig.brokerId).toUpperCase() as 'UPSTOX' | 'FYERS' | 'FIVEPAISA',
          apiKey: brokerConfig.apiKey,
          accessToken: brokerConfig.accessToken,
          clientId: brokerConfig.clientId,
        });
      }
      const assessment = evaluateOptionChainOiWall({
        symbol,
        side,
        spotPrice: payload.spotPrice,
        rows: payload.rows,
      });
      return res.json({ ok: true, assessment });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'OI Wall check failed.',
      });
    }
  });

  app.post('/api/algo/trades/:id/action', (req, res) => {
    const id = String(req.params.id || '');
    const action = req.body?.action as 'FLATTEN' | 'MOVE_SL_BE' | 'PROMOTE_BTST' | 'UPDATE_SL';
    if (!['FLATTEN', 'MOVE_SL_BE', 'PROMOTE_BTST', 'UPDATE_SL'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'Unsupported trade action.' });
    }
    const updated = applyManagedTradeAction(id, action, {
      price: typeof req.body?.price === 'number' ? req.body.price : undefined,
      sl: typeof req.body?.sl === 'number' ? req.body.sl : undefined,
    });
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Managed trade not found.' });
    }
    return res.json({ ok: true, trade: updated, trades: listManagedTrades() });
  });

  app.post('/api/algo/order/place', async (req, res) => {
    const brokerId = String(req.body?.brokerId ?? '').toUpperCase();
    const accessToken = String(req.body?.accessToken ?? '').trim();
    const apiKey = String(req.body?.apiKey ?? '').trim();
    const clientId = String(req.body?.clientId ?? '').trim();
    if ((brokerId !== 'UPSTOX' && brokerId !== 'FYERS') || !accessToken) {
      return res.status(brokerId === 'FIVEPAISA' ? 403 : 401).json({
        ok: false,
        error:
          brokerId === 'FIVEPAISA'
            ? '5paisa is enabled for Market Data API only (read-only). Live order placement is disabled.'
            : 'Connected Upstox or Fyers credentials required.',
      });
    }
    const order = req.body?.order;
    if (!order || !order.symbol || !order.qty) {
      return res.status(400).json({ ok: false, error: 'Valid order { symbol, side, qty, productType } required.' });
    }
    const dataset = getOrCreateDataset();
    const sym = String(order.symbol).trim().toUpperCase();
    const tradeSide: 'LONG' | 'SHORT' = order.side === 'SELL' ? 'SHORT' : 'LONG';
    const regime = evaluateMarketRegimeGovernor({
      stocks: dataset.stocks.slice(0, 510),
      tape: dataset.tape ?? [],
    });
    const stockObj = dataset.stocks.find((s) => s.ticker.toUpperCase() === sym);
    const eventPead = stockObj
      ? evaluateEventGuardAndPead({
          stock: stockObj,
          calendars: dataset.calendars ?? [],
          disclosures: dataset.reg30Disclosures ?? [],
          news: dataset.news ?? [],
        })
      : null;
    const throttleMatch = matchTradeThrottleRules({
      rules: computeAttributionThrottleRules(computeTradeAttributionReport(listManagedTrades())),
      side: tradeSide,
    });
    let oiWall: OiWallAssessment | null = null;
    if (getAlgoRiskConfig().enforceOiWallFilter && assertAllowedIndexOiSymbol(sym) !== null) {
      try {
        const chain = await fetchLiveOptionChainAndExpiries({
          dataset,
          symbol: sym,
          brokerConfig: { brokerId: brokerId as 'UPSTOX' | 'FYERS', apiKey, accessToken },
        });
        if (chain.sourceMode === 'BROKER_LIVE') {
          oiWall = evaluateOptionChainOiWall({
            symbol: sym,
            side: tradeSide,
            spotPrice: chain.spotPrice,
            rows: chain.rows,
          });
        }
      } catch {
        // non-fatal
      }
    }
    const result = await routeAlgoOrder(
      { brokerId: brokerId as 'UPSTOX' | 'FYERS' | 'FIVEPAISA', apiKey, accessToken, clientId },
      {
        symbol: sym,
        side: order.side === 'SELL' ? 'SELL' : 'BUY',
        qty: Number(order.qty),
        orderType: order.orderType || 'MARKET',
        productType: order.productType || 'INTRADAY',
        price: typeof order.price === 'number' ? order.price : undefined,
        triggerPrice: typeof order.triggerPrice === 'number' ? order.triggerPrice : undefined,
        stopLossPrice: typeof order.stopLossPrice === 'number' ? order.stopLossPrice : undefined,
        strategyId: order.strategyId || 'ALGO_COCKPIT',
        idempotencyKey: order.idempotencyKey,
      },
      {
        estimatedPrice: Number(order.estimatedPrice ?? order.price ?? 100),
        dailyAccountPnlPct: typeof req.body?.dailyAccountPnlPct === 'number' ? req.body.dailyAccountPnlPct : 0,
        openPositionsCount: typeof req.body?.openPositionsCount === 'number' ? req.body.openPositionsCount : 0,
        isFnoBanned: Boolean(req.body?.isFnoBanned),
        isClosingOrder: Boolean(req.body?.isClosingOrder),
        regime,
        eventPead,
        oiWall,
        attributionThrottle: throttleMatch,
      }
    );
    return res.status(result.ok ? 200 : 400).json({ ...result, auditLog: getAlgoAuditLog() });
  });

  app.post('/api/algo/order/book', async (req, res) => {
    const brokerId = String(req.body?.brokerId ?? '').toUpperCase();
    const accessToken = String(req.body?.accessToken ?? '').trim();
    const apiKey = String(req.body?.apiKey ?? '').trim();
    const clientId = String(req.body?.clientId ?? '').trim();
    if ((brokerId !== 'UPSTOX' && brokerId !== 'FYERS') || !accessToken) {
      return res.status(brokerId === 'FIVEPAISA' ? 403 : 401).json({
        ok: false,
        orders: [],
        error:
          brokerId === 'FIVEPAISA'
            ? '5paisa is enabled for Market Data API only (read-only). Order book / trading API is disabled.'
            : 'Connected Upstox or Fyers credentials required.',
      });
    }
    const book = await fetchBrokerOrderBook({
      brokerId: brokerId as 'UPSTOX' | 'FYERS',
      apiKey,
      accessToken,
      clientId,
    });
    return res.status(book.ok ? 200 : 502).json(book);
  });

  app.post('/api/algo/square-off-all', async (req, res) => {
    const brokerId = String(req.body?.brokerId ?? '').toUpperCase();
    const accessToken = String(req.body?.accessToken ?? '').trim();
    const apiKey = String(req.body?.apiKey ?? '').trim();
    const clientId = String(req.body?.clientId ?? '').trim();
    setKillSwitch(true);
    if ((brokerId !== 'UPSTOX' && brokerId !== 'FYERS') || !accessToken) {
      return res.json({
        ok: true,
        message:
          brokerId === 'FIVEPAISA'
            ? 'Kill Switch engaged (5paisa is Data API only — no live exit orders sent).'
            : 'Kill Switch engaged (no active execution broker token to exit).',
        config: getAlgoRiskConfig(),
        auditLog: getAlgoAuditLog(),
      });
    }
    const exitRes = await panicSquareOffBrokerPositions({
      brokerId: brokerId as 'UPSTOX' | 'FYERS',
      apiKey,
      accessToken,
      clientId,
    });
    return res.status(exitRes.ok ? 200 : 502).json({
      ...exitRes,
      config: getAlgoRiskConfig(),
      auditLog: getAlgoAuditLog(),
    });
  });

  app.get('/api/live-ticks-stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Replay latest cached ticks immediately on connect (Fyers + Upstox)
    const snapshot = [
      ...fyersWebSocketManager.getLatestTicks(),
      ...upstoxWebSocketManager.getLatestTicks(),
    ];
    if (snapshot.length > 0) {
      try {
        res.write(`data: ${JSON.stringify({ type: 'snapshot', ticks: snapshot })}\n\n`);
      } catch {
        // ignore write errors on immediate close
      }
    }

    const keepaliveTimer = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // ignore
      }
    }, 20_000);

    const pushTick = (tick: unknown) => {
      try {
        res.write(`data: ${JSON.stringify(tick)}\n\n`);
      } catch {
        // ignore
      }
    };
    const removeFyersListener = fyersWebSocketManager.addListener(pushTick);
    const removeUpstoxListener = upstoxWebSocketManager.addListener(pushTick);

    req.on('close', () => {
      clearInterval(keepaliveTimer);
      removeFyersListener();
      removeUpstoxListener();
    });
  });

  startAlgoOrchestratorScheduler();
  startNiftyExpiryAlphaScheduler(() => cachedDataset);
  startGiftNiftyScheduler(() => cachedDataset);
  startPremarketShockScheduler();
  startDbMaintenanceScheduler();
  startAlertMonitorScheduler(() => cachedDataset);
  wsCandleRecorder.start();
  startBrokerIvEodScheduler();
  // Frontend Vite middleware (dev) or static dist serving (prod)
  if (!IS_PROD || !fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.set('trust proxy', 1);
    app.set('etag', 'weak');
    app.use(
      express.static(DIST_DIR, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (
            filePath.includes(`${path.sep}tutorials${path.sep}audio${path.sep}`) ||
            filePath.includes(`${path.sep}landing${path.sep}`) ||
            filePath.endsWith('.svg') ||
            filePath.endsWith('.mp3') ||
            filePath.endsWith('.jpg') ||
            filePath.endsWith('.png') ||
            filePath.endsWith('.webp')
          ) {
            res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
          }
        },
      })
    );
    app.get('/assets/*', (_req, res) => {
      res.status(404).type('text/plain').send('Asset not found');
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachDeskCopilotLiveVoiceServer({
    httpServer,
    getDataset: async () => {
      let ds = getOrCreateDataset();
      if (!ds.stocks || ds.stocks.length === 0) {
        ds = await getLiveMarketDataset();
        cachedDataset = ds;
      }
      return ds;
    },
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`[${BRAND.name}] Listening on http://${HOST}:${PORT} (${IS_PROD ? 'prod' : 'dev'})`);
    void getDynamicFnoUnderlyings()
      .then(async (data) => {
        if (data.ok && data.tickers.length > 50) {
          setDynamicFnoTickers(data.tickers, data.source);
        }
        const diff = await getFnoUniverseDiff(data.tickers);
        console.log(
          `[FnoUniverse] Hydrated ${data.count} equity F&O underlyings (${data.source}) · drift +${diff.added.length}/-${diff.removed.length}` +
            (diff.sunsetSoon.length
              ? ` · sunset soon: ${diff.sunsetSoon.map((s) => `${s.ticker}(${s.lastExpiry})`).join(', ')}`
              : '')
        );
      })
      .catch(() => {});
    startRrgDailySnapshotScheduler(() => getLiveMarketDataset());
    startHandsFreePaperAlgoDaemon(getOrCreateDataset);
    telegramBotService.init({
      getDataset: getOrCreateDataset,
      getLiveMarketDataset: async () => {
        const ds = await getLiveMarketDataset();
        cachedDataset = ds;
        return ds;
      },
      getGenAiClient: getLazyGenAiClient,
    });
    // Warm live Nifty 500 cache in the background without blocking startup
    void getLiveMarketDataset()
      .then((ds) => {
        cachedDataset = ds;
        const m = getLiveApiMetrics();
        console.log(
          `[LiveMarket] Ready: ${ds.stocks.length} live Nifty 500 stocks (${m.lastRefreshHttpCalls} HTTP calls, cacheHit=${m.cacheHit})`
        );
        // Warm 1-year historical RRG daily snapshots in background
        void ensureHistoricalRrgBackfill(ds.stocks);
      })
      .catch((err) => {
        console.error('[LiveMarket] Initial warmup error:', err instanceof Error ? err.message : err);
      });
  });

  const shutdownTelegram = () => {
    telegramBotService.stop();
    void shutdownReadPool();
  };
  process.once('SIGINT', shutdownTelegram);
  process.once('SIGTERM', shutdownTelegram);
}

startServer().catch((err) => {
  console.error(`[${BRAND.name}] Fatal startup error:`, err);
  process.exit(1);
});
