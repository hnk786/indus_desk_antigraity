import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import {
  getSessionWindowMeta,
  isBeforeCutoff,
  isBtstWatchCandidate,
  normalizeSessionCutoff,
  SESSION_CUTOFF_OPTIONS,
  type SessionCutoff,
} from '../../../shared/sessionWindow';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CandlestickChart,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Layers,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  evaluateTechnoFundaUniverse,
  type TechnoFundaPreset,
} from '../../../server/engines/technoFundaGateEngine';
import type { AltronCombinedScanRow } from '../../../server/services/altronService';
import type {
  BtstAlertReviewRow,
  BtstReviewSummary,
} from '../../../server/services/altronBtstReviewService';
import { AltronQuantJournalPanel } from './AltronQuantJournalPanel';
import { AltronExpiryHistoryPanel } from './AltronExpiryHistoryPanel';
import { SetupSummaryStrip, type DensityMode } from './SetupSummaryStrip';
import type { RrgQuadrant, StockRecord } from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../data/nseUniverses';
import { authFetch } from '../../lib/authFetch';
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';
import { useLiveTicksSnapshot } from '../../lib/liveTickStore';
import { computeSectorRankings } from '../../utils/analytics';
import { addLiveTrackedTrade } from '../../utils/liveTradeJournal';
import { computePositionSize } from '../../utils/positionSizing';
import {
  computeDynamicOptionHitRates,
  makeOptionTelemetryKey,
} from '../../utils/optionHitRateStats';

interface AltronCombinedScreenerProps {
  stocks: StockRecord[];
  brokerConfig?: BrokerConfig;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

type AltronMode = 'ORB' | 'BTST' | 'BTST_REVIEW' | 'QUANT_JOURNAL' | 'EXPIRY_HISTORY';
type UniverseChoice = 'ALL_NSE' | 'NIFTY_500' | 'FNO_ALL' | 'NIFTY50';

const altronSessionRowsCache = new Map<
  string,
  { rows: AltronCombinedScanRow[]; updatedAtIst: string | null }
>();

function buildAutopilotCandidatePayload(
  r: AltronCombinedScanRow,
  entryPx: number,
  liveCmp: number,
  tf: { fundamentalPassed?: boolean; fundamentalScore?: number; rrgQuadrant?: string | null } | undefined,
  preset: TechnoFundaPreset
) {
  const c1 = r.candleTelemetry?.candle1;
  const c2 = r.candleTelemetry?.candle2;
  const candleLows = [c1?.low, c2?.low].filter((v): v is number => typeof v === 'number' && v > 0);
  const candleHighs = [c1?.high, c2?.high].filter((v): v is number => typeof v === 'number' && v > 0);
  return {
    ticker: r.ticker,
    side: r.orbSide,
    entry: entryPx,
    cmp: liveCmp,
    sl: r.sl,
    candleLow: candleLows.length > 0 ? Math.min(...candleLows) : null,
    candleHigh: candleHighs.length > 0 ? Math.max(...candleHighs) : null,
    orH: r.orH,
    orL: r.orL,
    tp1: r.tp1,
    tp2: r.tp2,
    tp3: r.tp3,
    tp1Label: r.tp1Label ?? null,
    tp2Label: r.tp2Label ?? null,
    tp3Label: r.tp3Label ?? null,
    tp1Score: r.tp1Score ?? null,
    tp2Score: r.tp2Score ?? null,
    tp3Score: r.tp3Score ?? null,
    orbStars: r.orbStars,
    btstScore: r.btst?.best.score ?? null,
    technoFunda: {
      preset,
      fundamentalPassed: tf?.fundamentalPassed ?? true,
      fundamentalScore: tf?.fundamentalScore ?? 50,
      rrgQuadrant: tf?.rrgQuadrant ?? null,
    },
  };
}

function getNext15mCountdownIst(): { label: string; isOpen: boolean; secRemaining: number } {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const ist = new Date(utcMs + 330 * 60_000);
  const day = ist.getDay();
  const secOfDay = ist.getHours() * 3600 + ist.getMinutes() * 60 + ist.getSeconds();
  const openSec = 9 * 3600 + 15 * 60;
  const closeSec = 15 * 3600 + 30 * 60;
  if (day === 0 || day === 6 || secOfDay < openSec || secOfDay >= closeSec) {
    return { label: 'Market Closed', isOpen: false, secRemaining: 0 };
  }
  const elapsed = secOfDay - openSec;
  const rem = 900 - (elapsed % 900);
  const mm = Math.floor(rem / 60);
  const ss = rem % 60;
  return {
    label: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
    isOpen: true,
    secRemaining: rem,
  };
}

export const AltronCombinedScreener: React.FC<AltronCombinedScreenerProps> = ({
  stocks,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [mode, setMode] = useState<AltronMode>(() => {
    const now = new Date();
    const ist = new Date(now.getTime() + (now.getTimezoneOffset() + 330) * 60_000);
    const mins = ist.getHours() * 60 + ist.getMinutes();
    return mins >= 13 * 60 && mins <= 15 * 60 + 30 ? 'BTST' : 'ORB';
  });
  const [universe, setUniverse] = useState<UniverseChoice>('NIFTY_500');
  const [density, setDensity] = useState<DensityMode>(() => {
    try {
      const saved = window.localStorage.getItem('indus_setup_density');
      return saved === 'SIMPLE' ? 'SIMPLE' : 'PRO';
    } catch {
      return 'PRO';
    }
  });
  const handleDensityChange = useCallback((next: DensityMode) => {
    setDensity(next);
    try {
      window.localStorage.setItem('indus_setup_density', next);
    } catch {
      // ignore storage failure
    }
  }, []);
  const [minOrbStars, setMinOrbStars] = useState<0 | 5 | 6 | 7>(5);
  const [orbSideFilter, setOrbSideFilter] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [only2ndCloseOrEntry, setOnly2ndCloseOrEntry] = useState(false);
  const [sessionCutoff, setSessionCutoff] = useState<SessionCutoff>(() => {
    try {
      return normalizeSessionCutoff(window.localStorage.getItem('ve_orb_session_cutoff_v1'), '13:30');
    } catch {
      return '13:30';
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('ve_orb_session_cutoff_v1', sessionCutoff);
    } catch {
      // ignore storage errors
    }
  }, [sessionCutoff]);
  const [vgmGradeFilter, setVgmGradeFilter] = useState<'ALL' | 'A' | 'AB'>('ALL');
  const [orbSortBy, setOrbSortBy] = useState<'STARS' | 'VGM' | 'GAIN'>('STARS');
  const [viewLayout, setViewLayout] = useState<'FLAT' | 'SECTORAL'>('FLAT');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [rrgFilter, setRrgFilter] = useState<'ALL' | RrgQuadrant>('ALL');
  const [oiFilter, setOiFilter] = useState<'ALL' | 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING'>('ALL');
  const [liveOiMap, setLiveOiMap] = useState<
    Record<string, { oiChangePct: number; pcr: number | null; totalOi: number; buildup: 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING' }>
  >({});
  const [isLoadingOi, setIsLoadingOi] = useState(false);

  const [minBtstStars, setMinBtstStars] = useState<0 | 6 | 7 | 8 | 9>(6);
  const [btstSideFilter, setBtstSideFilter] = useState<'ALL' | 'BTST' | 'STBT'>('ALL');
  const [btstStageFilter, setBtstStageFilter] = useState<'ALL' | 'PROVISIONAL' | 'FINAL'>('ALL');
  const [hideBlocked, setHideBlocked] = useState(false);

  const [reviewData, setReviewData] = useState<{
    alertDate: string;
    outcomeDate: string | null;
    availableDates: string[];
    source: 'LEDGER' | 'REPLAY';
    summary: BtstReviewSummary;
    rows: BtstAlertReviewRow[];
  } | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewTargetDate, setReviewTargetDate] = useState<string>('');
  const [reviewMinStars, setReviewMinStars] = useState<6 | 7 | 8>(6);
  const [reviewSideFilter, setReviewSideFilter] = useState<'ALL' | 'BTST' | 'STBT'>('ALL');
  const [reviewCostPct, setReviewCostPct] = useState<number>(0.1);

  const [autoRefresh15m, setAutoRefresh15m] = useState(true);
  const [countdown, setCountdown] = useState(() => getNext15mCountdownIst());
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [rows, setRows] = useState<AltronCombinedScanRow[]>([]);
  const [updatedAtIst, setUpdatedAtIst] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [tgStatus, setTgStatus] = useState<string | null>(null);
  const [technoFundaPreset, setTechnoFundaPreset] = useState<TechnoFundaPreset>('BALANCED_QUALITY');

  const loadBtstReview = useCallback(async () => {
    setReviewLoading(true);
    setReviewError(null);
    try {
      const effectiveBroker = brokerConfig?.accessToken
        ? brokerConfig
        : getActiveBrokerConfig();
      const resp = await authFetch('/api/altron/btst-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDate: reviewTargetDate || undefined,
          minStars: reviewMinStars,
          costPct: reviewCostPct,
          brokerConfig: effectiveBroker,
          stocks: stocks.slice(0, 120).map((s) => ({ ticker: s.ticker, sector: s.sector })),
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        alertDate?: string;
        outcomeDate?: string | null;
        availableDates?: string[];
        source?: 'LEDGER' | 'REPLAY';
        summary?: BtstReviewSummary;
        rows?: BtstAlertReviewRow[];
        error?: string;
      };
      if (!json.ok || !json.summary || !Array.isArray(json.rows)) {
        setReviewError(json.error ?? 'Failed to load BTST alert performance review.');
        return;
      }
      setReviewData({
        alertDate: json.alertDate ?? '',
        outcomeDate: json.outcomeDate ?? null,
        availableDates: Array.isArray(json.availableDates) ? json.availableDates : [],
        source: json.source ?? 'REPLAY',
        summary: json.summary,
        rows: json.rows,
      });
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'BTST review request failed.');
    } finally {
      setReviewLoading(false);
    }
  }, [brokerConfig, reviewTargetDate, reviewMinStars, reviewCostPct, stocks]);

  useEffect(() => {
    if (mode === 'BTST_REVIEW') {
      void loadBtstReview();
    }
  }, [mode, loadBtstReview]);
  const [onlyFundaPassed, setOnlyFundaPassed] = useState(true);
  const [targetThresholds, setTargetThresholds] = useState<[number, number, number]>([10, 20, 30]);
  const [optionTelemetryMap, setOptionTelemetryMap] = useState<
    Record<
      string,
      {
        ticker: string;
        optionType: 'CE' | 'PE';
        strike: number;
        expiry: string;
        tradingSymbol?: string;
        secondCloseDateIst: string;
        secondCloseTimeIst: string;
        secondCloseSpotPrice: number;
        entryOptionPrice: number | null;
        maxSameDayHighAfter: number | null;
        maxSameDayGainPct: number | null;
        hit10: boolean;
        hit20: boolean;
        hit30: boolean;
        dayClosePrice: number | null;
        dayCloseTimeIst: string | null;
        dayCloseGainPct: number | null;
        dayCloseIsLive: boolean;
        liveOptionLtp: number | null;
        dataSource?: string;
      }
    >
  >({});
  const [optionTelemetryDiag, setOptionTelemetryDiag] = useState<{
    hasLiveBroker: boolean;
    brokerId: string | null;
    requestedCount: number;
    resolvedContracts: number;
    liveLtpCount: number;
    candleSuccessCount: number;
    lastError: string | null;
  } | null>(null);
  const [autoPilotMode, setAutoPilotMode] = useState<'OFF' | 'PAPER' | 'LIVE_BROKER'>(() => {
    try {
      const saved = localStorage.getItem('nv_altron_autopilot_mode_v1');
      if (saved === 'OFF' || saved === 'PAPER' || saved === 'LIVE_BROKER') return saved;
    } catch {}
    return 'PAPER';
  });
  useEffect(() => {
    try {
      localStorage.setItem('nv_altron_autopilot_mode_v1', autoPilotMode);
    } catch {}
  }, [autoPilotMode]);
  const [autoPilotStatus, setAutoPilotStatus] = useState<string | null>(null);
  const autoDispatchedRef = React.useRef<Set<string>>(new Set());
  const scanAbortRef = React.useRef<AbortController | null>(null);

  const liveTicks = useLiveTicksSnapshot();

  const stockByTicker = useMemo(() => {
    const map = new Map<string, StockRecord>();
    for (const s of stocks) {
      map.set(s.ticker.trim().toUpperCase(), s);
    }
    return map;
  }, [stocks]);

  const sectorRrgMap = useMemo(() => {
    const rankings = computeSectorRankings(stocks);
    const map = new Map<string, RrgQuadrant>();
    for (const r of rankings) {
      map.set(r.sector, r.quadrant);
    }
    return map;
  }, [stocks]);

  const technoFundaGateMap = useMemo(
    () =>
      evaluateTechnoFundaUniverse({
        stocks,
        preset: technoFundaPreset,
        sectorRrgMap,
      }),
    [stocks, technoFundaPreset, sectorRrgMap]
  );

  const fetchLiveOiForFnoRows = useCallback(
    async (targetRows: AltronCombinedScanRow[]) => {
      const activeBroker =
        brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
          ? brokerConfig
          : getActiveBrokerConfig();
      if (!activeBroker?.accessToken) {
        setTgStatus('Connect Upstox or Fyers in Broker Settings to load live F&O Open Interest.');
        return;
      }
      const fnoTargets = targetRows
        .filter((r) => isNiftyFnoTicker(r.ticker) && !liveOiMap[r.ticker])
        .slice(0, 18);
      if (fnoTargets.length === 0) return;
      setIsLoadingOi(true);
      try {
        const results = await Promise.allSettled(
          fnoTargets.map(async (r) => {
            const resp = await fetch('/api/fno/derivatives-live', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ symbol: r.ticker, brokerConfig: activeBroker }),
            });
            const json = (await resp.json()) as {
              ok?: boolean;
              oiChangePct?: number;
              pcr?: number | null;
              totalCallOi?: number;
              totalPutOi?: number;
            };
            if (!resp.ok || !json.ok) return null;
            const oiChg = Number(json.oiChangePct ?? 0);
            const st = stockByTicker.get(r.ticker.toUpperCase());
            const priceUp = (st?.change1dPct ?? 0) >= 0 || r.orbSide === 'LONG';
            const buildup: 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING' =
              priceUp && oiChg >= 0
                ? 'LONG_BUILDUP'
                : priceUp && oiChg < 0
                ? 'SHORT_COVERING'
                : !priceUp && oiChg >= 0
                ? 'SHORT_BUILDUP'
                : 'LONG_UNWINDING';
            return {
              ticker: r.ticker,
              data: {
                oiChangePct: oiChg,
                pcr: json.pcr ?? null,
                totalOi: (json.totalCallOi ?? 0) + (json.totalPutOi ?? 0),
                buildup,
              },
            };
          })
        );
        setLiveOiMap((prev) => {
          const next = { ...prev };
          for (const res of results) {
            if (res.status === 'fulfilled' && res.value) {
              next[res.value.ticker] = res.value.data;
            }
          }
          return next;
        });
      } finally {
        setIsLoadingOi(false);
      }
    },
    [brokerConfig, liveOiMap, stockByTicker]
  );

  const getLiveRowStats = useCallback(
    (r: AltronCombinedScanRow) => {
      const tick = liveTicks.ticksBySymbol.get(r.ticker.toUpperCase());
      const liveCmp = tick && tick.ltp > 0 ? tick.ltp : r.cmp;
      const stock = stockByTicker.get(r.ticker.toUpperCase());
      const vgmScore = stock?.vgmScore ?? 0;
      const vgmGrade = stock?.vgmGrade ?? '—';
      const dir = r.orbSide === 'SHORT' ? -1 : 1;
      const gainPct =
        r.entry && r.entry > 0 && liveCmp > 0
          ? ((liveCmp - r.entry) * dir) / r.entry * 100
          : r.entryGainPct;
      const risk = r.entry && r.sl ? Math.abs(r.entry - r.sl) : 0;
      const rMultiple =
        r.entry && risk > 0.01 && liveCmp > 0
          ? ((liveCmp - r.entry) * dir) / risk
          : r.entryRMultiple;
      return { liveCmp, vgmScore, vgmGrade, gainPct, rMultiple };
    },
    [liveTicks.ticksBySymbol, stockByTicker]
  );

  const targetStocks = useMemo(() => {
    if (universe === 'NIFTY50') {
      return stocks
        .filter((s) => isNifty50Ticker(s.ticker))
        .map((s) => ({ ticker: s.ticker, sector: s.sector, cmp: s.cmp }));
    }
    if (universe === 'FNO_ALL') {
      return stocks
        .filter((s) => isNiftyFnoTicker(s.ticker))
        .map((s) => ({ ticker: s.ticker, sector: s.sector, cmp: s.cmp }));
    }
    if (universe === 'ALL_NSE') {
      return stocks.map((s) => ({ ticker: s.ticker, sector: s.sector, cmp: s.cmp }));
    }
    return stocks
      .slice(0, 510)
      .map((s) => ({ ticker: s.ticker, sector: s.sector, cmp: s.cmp }));
  }, [stocks, universe]);

  const stage1PassedCount = useMemo(() => {
    if (technoFundaPreset === 'OFF') return targetStocks.length;
    let count = 0;
    for (const st of targetStocks) {
      if (technoFundaGateMap.resultsByTicker.get(st.ticker.toUpperCase())?.fundamentalPassed) {
        count++;
      }
    }
    return count;
  }, [targetStocks, technoFundaGateMap, technoFundaPreset]);

  const runScan = useCallback(async (forceFull = false) => {
    if (targetStocks.length === 0) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const activeBroker =
      brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
        ? brokerConfig
        : getActiveBrokerConfig();
    const validBroker =
      activeBroker?.accessToken && activeBroker.accessToken.trim().length > 4
        ? activeBroker
        : undefined;
    const sessionKey = `${universe}|${validBroker?.brokerId ?? 'YAHOO'}`;

    const accumulated = new Map<string, AltronCombinedScanRow>();
    if (!forceFull) {
      const memHit = altronSessionRowsCache.get(sessionKey);
      if (memHit && memHit.rows.length > 0) {
        setRows(memHit.rows);
        setUpdatedAtIst(memHit.updatedAtIst);
      }
    }

    setIsScanning(true);
    setScanError(null);
    setScanProgress({ done: 0, total: targetStocks.length });

    let pendingStocks = targetStocks;

    try {
      // 1. Check server EOD / live row cache first in a single call (instant after close or repeat visits)
      if (!forceFull) {
        try {
          const cacheResp = await fetch('/api/altron/cached-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              tickers: targetStocks.map((s) => s.ticker),
              brokerConfig: validBroker,
            }),
          });
          if (cacheResp.ok) {
            const cacheJson = (await cacheResp.json()) as {
              ok?: boolean;
              rows?: AltronCombinedScanRow[];
              missingTickers?: string[];
              updatedAtIst?: string;
            };
            if (cacheJson.ok && Array.isArray(cacheJson.rows) && cacheJson.rows.length > 0) {
              for (const r of cacheJson.rows) {
                accumulated.set(r.ticker, r);
              }
              const cachedList = Array.from(accumulated.values());
              setRows(cachedList);
              setUpdatedAtIst(cacheJson.updatedAtIst ?? null);
              setScanProgress({
                done: cachedList.length,
                total: targetStocks.length,
              });
              const missingSet = new Set(
                (cacheJson.missingTickers ?? []).map((t) => t.toUpperCase())
              );
              pendingStocks = targetStocks.filter((s) =>
                missingSet.has(s.ticker.toUpperCase())
              );
              altronSessionRowsCache.set(sessionKey, {
                rows: cachedList,
                updatedAtIst: cacheJson.updatedAtIst ?? null,
              });
            }
          }
        } catch (cacheErr) {
          if ((cacheErr as { name?: string })?.name === 'AbortError') return;
        }
      }

      if (pendingStocks.length === 0) {
        setScanProgress({ done: targetStocks.length, total: targetStocks.length });
        return;
      }

      const CHUNK_SIZE = 30;
      const alreadyDone = targetStocks.length - pendingStocks.length;

      for (let i = 0; i < pendingStocks.length; i += CHUNK_SIZE) {
        if (controller.signal.aborted) return;
        const batch = pendingStocks.slice(i, i + CHUNK_SIZE);
        const resp = await fetch('/api/altron/combined-scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            stocks: batch,
            brokerConfig: validBroker,
          }),
        });
        const json = await resp.json();
        if (!resp.ok || !json.ok) {
          throw new Error(json.error || `HTTP ${resp.status}`);
        }
        const batchRows: AltronCombinedScanRow[] = Array.isArray(json.rows) ? json.rows : [];
        for (const r of batchRows) {
          accumulated.set(r.ticker, r);
        }
        const nextRows = Array.from(accumulated.values());
        setRows(nextRows);
        setUpdatedAtIst(json.updatedAtIst ?? null);
        altronSessionRowsCache.set(sessionKey, {
          rows: nextRows,
          updatedAtIst: json.updatedAtIst ?? null,
        });
        setScanProgress({
          done: Math.min(targetStocks.length, alreadyDone + i + batch.length),
          total: targetStocks.length,
        });
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setScanError(err instanceof Error ? err.message : `${BRAND.engines.orb.name} 15m scan failed.`);
    } finally {
      if (!controller.signal.aborted) {
        setIsScanning(false);
      }
    }
  }, [targetStocks, brokerConfig, universe]);

  // Initial scan on mount / universe change / first stocks hydration (cache-first)
  const hasStocks = targetStocks.length > 0;
  useEffect(() => {
    if (!hasStocks) return;
    void runScan(false);
    return () => {
      scanAbortRef.current?.abort();
    };
  }, [universe, hasStocks]); // eslint-disable-line react-hooks/exhaustive-deps

  // 15m IST bar-close timer (fires at most once per 15m close)
  useEffect(() => {
    let lastTriggeredSlot = '';
    const timer = window.setInterval(() => {
      const next = getNext15mCountdownIst();
      setCountdown(next);
      if (autoRefresh15m && next.isOpen && next.secRemaining <= 1) {
        const slotKey = `${Math.floor(Date.now() / (15 * 60_000))}`;
        if (slotKey !== lastTriggeredSlot) {
          lastTriggeredSlot = slotKey;
          void runScan();
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoRefresh15m, runScan]);

  const orbFiltered = useMemo(() => {
    return rows
      .filter((r) => {
        if (minOrbStars > 0 && r.orbStars < minOrbStars) return false;
        if (orbSideFilter !== 'ALL' && r.orbSide !== orbSideFilter) return false;
        if (only2ndCloseOrEntry && r.orbSignalState !== 'ENTRY' && r.orbSignalState !== '2ND_CLOSE') {
          return false;
        }
        if (
          sessionCutoff !== 'ALL' &&
          (r.orbSignalState === 'ENTRY' || r.orbSignalState === '2ND_CLOSE') &&
          !isBeforeCutoff(r.last2CloseTimeIst, sessionCutoff)
        ) {
          return false;
        }
        if (vgmGradeFilter !== 'ALL') {
          const grade = stockByTicker.get(r.ticker.toUpperCase())?.vgmGrade ?? 'C';
          if (vgmGradeFilter === 'A' && grade !== 'A') return false;
          if (vgmGradeFilter === 'AB' && grade !== 'A' && grade !== 'B') return false;
        }
        if (sectorFilter !== 'ALL' && (r.sector || 'Other') !== sectorFilter) return false;
        if (rrgFilter !== 'ALL') {
          const q = sectorRrgMap.get(r.sector);
          if (q !== rrgFilter) return false;
        }
        if (oiFilter !== 'ALL') {
          const oiInfo = liveOiMap[r.ticker];
          if (!oiInfo || oiInfo.buildup !== oiFilter) return false;
        }
        if (onlyFundaPassed && technoFundaPreset !== 'OFF') {
          const tf = technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase());
          if (tf && !tf.fundamentalPassed) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (orbSortBy === 'VGM') {
          const va = stockByTicker.get(a.ticker.toUpperCase())?.vgmScore ?? 0;
          const vb = stockByTicker.get(b.ticker.toUpperCase())?.vgmScore ?? 0;
          if (vb !== va) return vb - va;
        }
        if (orbSortBy === 'GAIN') {
          const ga = getLiveRowStats(a).gainPct ?? -999;
          const gb = getLiveRowStats(b).gainPct ?? -999;
          if (gb !== ga) return gb - ga;
        }
        const stateRank = (s: AltronCombinedScanRow['orbSignalState']) =>
          s === 'ENTRY' ? 3 : s === '2ND_CLOSE' ? 2 : s === '1ST_CLOSE' ? 1 : 0;
        const sr = stateRank(b.orbSignalState) - stateRank(a.orbSignalState);
        if (sr !== 0) return sr;
        return b.orbStars - a.orbStars;
      });
  }, [rows, minOrbStars, orbSideFilter, only2ndCloseOrEntry, sessionCutoff, vgmGradeFilter, orbSortBy, sectorFilter, rrgFilter, oiFilter, liveOiMap, sectorRrgMap, stockByTicker, getLiveRowStats, onlyFundaPassed, technoFundaPreset, technoFundaGateMap]);

  // Stage 3: Automated Algo Dispatch for Techno-Funda Qualified ENTRY signals (6★+)
  const optionHitRates = useMemo(
    () => computeDynamicOptionHitRates(orbFiltered, optionTelemetryMap, targetThresholds),
    [orbFiltered, optionTelemetryMap, targetThresholds]
  );

  const visibleOrbKey = useMemo(
    () =>
      orbFiltered
        .filter(
          (r) =>
            (r.orbSignalState === 'ENTRY' ||
              r.orbSignalState === '2ND_CLOSE' ||
              r.orbSignalState === 'FAILED_BO') &&
            (r.last2CloseSpotPrice ?? r.entry ?? r.cmp) > 0
        )
        .slice(0, 64)
        .map((r) => makeOptionTelemetryKey(r))
        .join(','),
    [orbFiltered]
  );

  useEffect(() => {
    if (mode !== 'ORB' || orbFiltered.length === 0) return;
    const activeBroker =
      brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
        ? brokerConfig
        : getActiveBrokerConfig();

    const candidates = orbFiltered
      .filter(
        (r) =>
          (r.orbSignalState === 'ENTRY' ||
            r.orbSignalState === '2ND_CLOSE' ||
            r.orbSignalState === 'FAILED_BO') &&
          (r.last2CloseSpotPrice ?? r.entry ?? r.cmp) > 0
      )
      .slice(0, 64);
    if (candidates.length === 0) return;

    let cancelled = false;
    const CHUNK = 16;

    const runProgressive = async () => {
      for (let i = 0; i < candidates.length; i += CHUNK) {
        if (cancelled) break;
        const batch = candidates.slice(i, i + CHUNK);
        try {
          const res = await authFetch('/api/altron/orb-option-telemetry', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              brokerConfig: activeBroker,
              items: batch.map((r) => ({
                ticker: r.ticker,
                orbSide: r.orbSide,
                secondCloseSpotPrice: r.last2CloseSpotPrice ?? r.entry ?? r.cmp,
                secondCloseDateIst: r.last2CloseDateIst ?? null,
                secondCloseTimeIst: r.last2CloseTimeIst,
                secondCloseTimestampMs: r.last2CloseTimestampMs ?? null,
                orbStars: r.orbStars,
                orbSignalState: r.orbSignalState,
                orH: r.orH ?? null,
                orL: r.orL ?? null,
              })),
            }),
          });
          const json = (await res.json()) as {
            ok?: boolean;
            telemetry?: typeof optionTelemetryMap;
            diagnostics?: typeof optionTelemetryDiag;
          };
          if (cancelled) break;
          if (json.diagnostics) setOptionTelemetryDiag(json.diagnostics);
          if (json.ok && json.telemetry) {
            const keyedPatch: typeof optionTelemetryMap = {};
            for (const row of batch) {
              const raw = json.telemetry[row.ticker.toUpperCase()];
              if (raw) {
                keyedPatch[makeOptionTelemetryKey(row)] = raw;
              }
            }
            if (Object.keys(keyedPatch).length > 0) {
              setOptionTelemetryMap((prev) => ({ ...prev, ...keyedPatch }));
            }
          }
          if (json.diagnostics && !json.diagnostics.hasLiveBroker) break;
        } catch {
          // non-fatal
        }
      }
    };

    void runProgressive();

    // Auto-refresh live option LTPs & hit rates every 90s during 09:15–15:30 IST while tab is visible
    const isTradingWindow = () => {
      const ist = new Date(Date.now() + 330 * 60_000);
      const d = ist.getUTCDay();
      const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
      return d >= 1 && d <= 5 && hhmm >= 915 && hhmm <= 1530;
    };
    const intervalId = activeBroker?.accessToken
      ? setInterval(() => {
          if (document.visibilityState === 'visible' && isTradingWindow()) {
            void runProgressive();
          }
        }, 90_000)
      : null;

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [mode, visibleOrbKey, brokerConfig]);

  useEffect(() => {
    if (autoPilotMode === 'OFF') {
      setAutoPilotStatus(null);
      return;
    }
    const istNow = new Date(Date.now() + 330 * 60_000);
    const day = istNow.getUTCDay();
    const hhmm = istNow.getUTCHours() * 100 + istNow.getUTCMinutes();
    if (day === 0 || day === 6 || hhmm < 915 || hhmm > 1530) {
      setAutoPilotStatus(
        `Auto-Pilot (${autoPilotMode}): Armed — waiting for NSE trading window (09:15–15:30 IST Mon–Fri).`
      );
      return;
    }
    if (rows.length === 0) return;
    const readyCandidates = rows
      .filter((r) => {
        if (r.orbStars < 6) return false;
        if (autoPilotMode === 'LIVE_BROKER' && r.orbSignalState !== 'ENTRY') return false;
        if (
          autoPilotMode === 'PAPER' &&
          r.orbSignalState !== 'ENTRY' &&
          r.orbSignalState !== '2ND_CLOSE'
        ) {
          return false;
        }
        const tf = technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase());
        if (technoFundaPreset !== 'OFF' && tf && !tf.fundamentalPassed) return false;
        const key = `${autoPilotMode}:${r.ticker}:${r.orbSide}`;
        return !autoDispatchedRef.current.has(key);
      })
      .slice(0, 10);

    if (readyCandidates.length === 0) {
      setAutoPilotStatus(
        `Auto-Pilot (${autoPilotMode}): Monitoring — no new 6★/7★ setups yet (or already routed).`
      );
      return;
    }
    for (const c of readyCandidates) {
      autoDispatchedRef.current.add(`${autoPilotMode}:${c.ticker}:${c.orbSide}`);
    }

    const activeBroker =
      brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
        ? brokerConfig
        : getActiveBrokerConfig();

    void authFetch('/api/algo/techno-funda-autopilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: autoPilotMode,
        productType: 'INTRADAY',
        brokerConfig: activeBroker,
        candidates: readyCandidates.map((r) =>
          buildAutopilotCandidatePayload(
            r,
            r.entry ?? r.cmp,
            r.cmp,
            technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase()),
            technoFundaPreset
          )
        ),
      }),
    })
      .then((res) => res.json())
      .then((json: { ok?: boolean; processed?: Array<{ status: string }>; error?: string }) => {
        if (!json.ok) {
          setAutoPilotStatus(`Auto-Pilot (${autoPilotMode}): ${json.error || 'Dispatch failed'}`);
          return;
        }
        const filled = (json.processed ?? []).filter((p) => p.status.includes('FILLED')).length;
        const blocked = (json.processed ?? []).length - filled;
        setAutoPilotStatus(
          `Auto-Pilot (${autoPilotMode}): ${filled} routed, ${blocked} risk-blocked (${readyCandidates.length} evaluated)`
        );
      })
      .catch(() => {
        setAutoPilotStatus(`Auto-Pilot (${autoPilotMode}): Network error during dispatch`);
      });
  }, [autoPilotMode, rows, technoFundaGateMap, technoFundaPreset, brokerConfig]);

  const sectoralSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        sector: string;
        quadrant: RrgQuadrant | null;
        longCount: number;
        shortCount: number;
        gainSum: number;
        gainCount: number;
        rows: AltronCombinedScanRow[];
      }
    >();
    for (const r of orbFiltered) {
      const sec = r.sector || 'Other';
      const cur = map.get(sec) ?? {
        sector: sec,
        quadrant: sectorRrgMap.get(sec) ?? null,
        longCount: 0,
        shortCount: 0,
        gainSum: 0,
        gainCount: 0,
        rows: [],
      };
      if (r.orbSide === 'LONG') cur.longCount += 1;
      else cur.shortCount += 1;
      const g = getLiveRowStats(r).gainPct;
      if (g !== null) {
        cur.gainSum += g;
        cur.gainCount += 1;
      }
      cur.rows.push(r);
      map.set(sec, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.rows.length - a.rows.length);
  }, [orbFiltered, sectorRrgMap, getLiveRowStats]);

  const executiveKpis = useMemo(() => {
    let longs = 0;
    let shorts = 0;
    let topTicker = '—';
    let topGain = -999;
    let rSum = 0;
    let rCount = 0;
    for (const r of orbFiltered) {
      if (r.orbSide === 'LONG') longs += 1;
      else shorts += 1;
      const st = getLiveRowStats(r);
      if (st.gainPct !== null && st.gainPct > topGain) {
        topGain = st.gainPct;
        topTicker = r.ticker;
      }
      if (st.rMultiple !== null) {
        rSum += st.rMultiple;
        rCount += 1;
      }
    }
    const leadingSector =
      sectoralSummary.find((s) => s.quadrant === 'LEADING')?.sector ??
      sectoralSummary[0]?.sector ??
      '—';
    return {
      longs,
      shorts,
      leadingSector,
      topTicker,
      topGain: topGain > -999 ? topGain : null,
      avgR: rCount > 0 ? Number((rSum / rCount).toFixed(2)) : null,
    };
  }, [orbFiltered, sectoralSummary, getLiveRowStats]);

  const btstFiltered = useMemo(() => {
    return rows
      .filter((r) => {
        const bt = r.btst;
        if (!bt) return false;
        const sideObj =
          btstSideFilter === 'BTST' ? bt.btst : btstSideFilter === 'STBT' ? bt.stbt : bt.best;
        if (minBtstStars > 0 && sideObj.score < minBtstStars) return false;
        if (btstStageFilter !== 'ALL' && sideObj.stage !== btstStageFilter) return false;
        if (hideBlocked && sideObj.verdict === 'BLOCKED') return false;
        return true;
      })
      .sort((a, b) => {
        const getObj = (row: AltronCombinedScanRow) =>
          btstSideFilter === 'BTST'
            ? row.btst!.btst
            : btstSideFilter === 'STBT'
            ? row.btst!.stbt
            : row.btst!.best;
        return getObj(b).score - getObj(a).score;
      });
  }, [rows, minBtstStars, btstSideFilter, btstStageFilter, hideBlocked]);

  const handlePushTelegram = async () => {
    setTgStatus(null);
    let botToken = '';
    let chatId = '';
    try {
      const raw = localStorage.getItem('nv_telegram_alert_cfg_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        botToken = parsed.botToken || '';
        chatId = parsed.chatId || '';
      }
    } catch {}

    const lines =
      mode === 'ORB'
        ? orbFiltered.slice(0, 10).map(
            (r, i) =>
              `${i + 1}. *${r.ticker}* (${r.orbSide} ${r.orbStars}★/7 · ${r.orbSignalState}) ₹${r.cmp} ${r.tp1 ? `→ T1 ₹${r.tp1}` : ''}`
          )
        : btstFiltered.slice(0, 10).map((r, i) => {
            const obj =
              btstSideFilter === 'BTST'
                ? r.btst!.btst
                : btstSideFilter === 'STBT'
                ? r.btst!.stbt
                : r.btst!.best;
            return `${i + 1}. *${r.ticker}* (${obj.side} ${obj.score}★/9 · ${obj.stage} · ${obj.verdict}) ₹${r.cmp}`;
          });

    const msg =
      mode === 'ORB'
        ? `⚡ *${BRAND.engines.orb.name} 15m ORB Screener (${minOrbStars}★+)*\n${lines.join('\n') || 'No matching ORB setups.'}`
        : `🌙 *${BRAND.engines.orb.name} BTST/STBT Screener (${minBtstStars}★+/9)*\n${lines.join('\n') || 'No matching BTST/STBT setups.'}`;

    try {
      const resp = await authFetch('/api/alerts/telegram-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken, chatId, message: msg }),
      });
      const json = await resp.json().catch(() => null);
      setTgStatus(
        resp.ok && json?.ok
          ? `Pushed top ${lines.length} setups to Telegram.`
          : json?.error || 'Configure Telegram Chat ID in Bot/Alerts first.'
      );
    } catch {
      setTgStatus('Failed to send Telegram alert.');
    }
  };

  return (
    <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden space-y-0">
      {/* Header & Module Switcher */}
      <div className="px-4 py-3 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="w-4 h-4 text-nv-accent" />
            <h2 className="text-sm font-bold text-nv-ink font-display">
              {BRAND.engines.orb.name} Combined Screener · 7★ 15m ORB + 9★ BTST/STBT
            </h2>
            {updatedAtIst && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                Scanned {rows.length} stocks @ {updatedAtIst}
              </span>
            )}
          </div>
          <p className="text-[11px] text-nv-ink-subtle">
            Live multi-timeframe Supertrend + Same-Slot Vol + Confluence Zones + Provisional/FINAL BTST/STBT ratings
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 15m Bar-Close Countdown */}
          <button
            type="button"
            onClick={() => setAutoRefresh15m((v) => !v)}
            title="Toggle automatic 15-minute bar-close re-scan"
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded border text-[11px] font-mono cursor-pointer ${
              autoRefresh15m
                ? 'bg-nv-accent/15 border-nv-accent/40 text-nv-accent'
                : 'bg-nv-canvas border-nv-border text-nv-ink-muted'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>15m Auto {autoRefresh15m ? 'ON' : 'OFF'}</span>
            {countdown.isOpen && <span className="font-bold">({countdown.label})</span>}
          </button>

          <select
            aria-label={`${BRAND.engines.orb.name} Screener Universe`}
            value={universe}
            onChange={(e) => setUniverse(e.target.value as UniverseChoice)}
            className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink cursor-pointer"
          >
            <option value="NIFTY_500">Nifty 500 ({Math.min(500, stocks.length)})</option>
            <option value="ALL_NSE">Entire NSE ({stocks.length})</option>
            <option value="FNO_ALL">Nifty F&amp;O</option>
            <option value="NIFTY50">Nifty 50 (50)</option>
          </select>

          <button
            type="button"
            onClick={() => void runScan(true)}
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-[11px] font-semibold cursor-pointer disabled:opacity-60"
          >
            {isScanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {isScanning
              ? `Scanning 15m (${scanProgress.done}/${scanProgress.total})...`
              : 'Scan 15m Now'}
          </button>

          <button
            type="button"
            onClick={() => void fetchLiveOiForFnoRows(orbFiltered)}
            disabled={isLoadingOi}
            title="Fetch real Open Interest & Buildup from connected broker for top F&O setups"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] font-semibold text-sky-400 cursor-pointer disabled:opacity-60"
          >
            {isLoadingOi ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
            {isLoadingOi ? 'Syncing OI...' : 'Load Live OI'}
          </button>

          <button
            type="button"
            onClick={handlePushTelegram}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] font-semibold text-nv-ink cursor-pointer"
          >
            <Send className="w-3 h-3 text-nv-positive" />
            Telegram
          </button>
        </div>
      </div>

      {/* 3-Stage Techno-Funda Algo Funnel Bar */}
      <div className="px-4 py-2 bg-nv-canvas/70 border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-semibold text-nv-ink">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Techno-Funda Funnel:
          </span>
          <span className="font-mono px-2 py-0.5 rounded bg-nv-surface border border-nv-border text-nv-ink-2">
            Universe {targetStocks.length}
          </span>
          <span className="text-nv-ink-subtle">→</span>
          <span className="font-mono px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-semibold">
            1. Quality {stage1PassedCount}
          </span>
          <span className="text-nv-ink-subtle">→</span>
          <span className="font-mono px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-400 font-semibold">
            2. Ready {orbFiltered.length}
          </span>
          <span className="text-nv-ink-subtle">→</span>
          <span className="font-mono px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-400 font-semibold">
            3. Algo Armed {orbFiltered.filter((r) => r.orbSignalState === 'ENTRY' && r.orbStars >= 6).length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Fundamental Quality Gate"
            value={technoFundaPreset}
            onChange={(e) => setTechnoFundaPreset(e.target.value as TechnoFundaPreset)}
            className="h-6 px-2 rounded bg-nv-surface border border-nv-border text-[10.5px] text-nv-ink cursor-pointer"
          >
            <option value="BALANCED_QUALITY">Funda Gate: Balanced Quality</option>
            <option value="STRICT_INSTITUTIONAL">Funda Gate: Strict Institutional</option>
            <option value="OFF">Funda Gate: Off (Pure Price)</option>
          </select>

          <label className="inline-flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyFundaPassed}
              onChange={(e) => setOnlyFundaPassed(e.target.checked)}
              className="accent-emerald-500"
            />
            Quality Only
          </label>

          <div className="flex items-center gap-0.5 bg-nv-surface p-0.5 rounded border border-nv-border">
            <Zap className="w-3 h-3 text-amber-400 mx-1" />
            {(['OFF', 'PAPER', 'LIVE_BROKER'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setAutoPilotMode(m)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                  autoPilotMode === m
                    ? m === 'LIVE_BROKER'
                      ? 'bg-rose-500/20 text-rose-400 font-bold'
                      : m === 'PAPER'
                      ? 'bg-emerald-500/20 text-emerald-400 font-bold'
                      : 'bg-nv-canvas text-nv-ink font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {m === 'LIVE_BROKER' ? 'LIVE ALGO' : m === 'PAPER' ? 'PAPER ALGO' : 'MANUAL'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {autoPilotStatus && (
        <div className="px-4 py-1.5 bg-emerald-500/10 border-b border-emerald-500/25 text-[11px] text-emerald-700 dark:text-emerald-300 font-mono">
          {autoPilotStatus}
        </div>
      )}

      {/* Unified At-a-Glance Summary Strip + Simple / Pro Toggle */}
      {(mode === 'ORB' || mode === 'BTST') && (
        <div className="px-4 py-2.5 border-b border-nv-border bg-nv-surface/60">
          <SetupSummaryStrip
            desk="ALTRON"
            readyCount={mode === 'ORB' ? executiveKpis.longs + executiveKpis.shorts : rows.length}
            bullCount={mode === 'ORB' ? executiveKpis.longs : 0}
            bearCount={mode === 'ORB' ? executiveKpis.shorts : 0}
            dataStatusLabel={rows.length > 0 ? `${rows.length} rows · Live` : 'Ready to scan'}
            dataStatusTone={rows.length > 0 ? 'bull' : 'neutral'}
            density={density}
            onDensityChange={handleDensityChange}
            onSelectSymbol={(sym) => onInspectStock(sym)}
          />
        </div>
      )}

      {/* Executive KPI Strip */}
      {rows.length > 0 && mode === 'ORB' && (
        <div className="px-4 py-2.5 border-b border-nv-border bg-nv-surface grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg bg-nv-canvas border border-nv-border px-3 py-1.5">
            <div className="text-[10px] text-nv-ink-muted">Active Setups (Long / Short)</div>
            <div className="font-mono font-bold mt-0.5">
              <span className="text-nv-positive">{executiveKpis.longs} Long</span>
              <span className="text-nv-ink-subtle mx-1">/</span>
              <span className="text-nv-negative">{executiveKpis.shorts} Short</span>
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border px-3 py-1.5">
            <div className="text-[10px] text-nv-ink-muted">Leading Active Sector</div>
            <div className="font-semibold text-sky-400 truncate mt-0.5">
              {executiveKpis.leadingSector}
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border px-3 py-1.5">
            <div className="text-[10px] text-nv-ink-muted">Top Gainer Since Entry</div>
            <div className="font-mono font-bold text-nv-positive mt-0.5">
              {executiveKpis.topTicker}{' '}
              {executiveKpis.topGain !== null
                ? `(${executiveKpis.topGain >= 0 ? '+' : ''}${executiveKpis.topGain.toFixed(2)}%)`
                : ''}
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border px-3 py-1.5">
            <div className="text-[10px] text-nv-ink-muted">Avg Live R-Multiple</div>
            <div className="font-mono font-bold text-nv-ink mt-0.5">
              {executiveKpis.avgR !== null
                ? `${executiveKpis.avgR >= 0 ? '+' : ''}${executiveKpis.avgR}R`
                : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Sectoral RRG Summary Strip */}
      {sectoralSummary.length > 0 && mode === 'ORB' && (
        <div className="px-4 py-2 border-b border-nv-border bg-nv-chrome/60 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSectorFilter('ALL')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border shrink-0 cursor-pointer ${
              sectorFilter === 'ALL'
                ? 'bg-sky-500/15 text-sky-400 border-sky-400/50'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            All Sectors ({orbFiltered.length})
          </button>
          {sectoralSummary.slice(0, 12).map((sec) => {
            const avgG = sec.gainCount > 0 ? sec.gainSum / sec.gainCount : null;
            const qCol =
              sec.quadrant === 'LEADING'
                ? 'text-emerald-400'
                : sec.quadrant === 'IMPROVING'
                ? 'text-sky-400'
                : sec.quadrant === 'WEAKENING'
                ? 'text-amber-400'
                : 'text-rose-400';
            return (
              <button
                key={sec.sector}
                type="button"
                onClick={() => setSectorFilter(sectorFilter === sec.sector ? 'ALL' : sec.sector)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] border shrink-0 cursor-pointer ${
                  sectorFilter === sec.sector
                    ? 'bg-sky-500/15 text-sky-300 border-sky-400/50 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:border-sky-400/40'
                }`}
              >
                <span>{sec.sector}</span>
                {sec.quadrant && (
                  <span className={`text-[9.5px] font-bold uppercase ${qCol}`}>
                    {sec.quadrant}
                  </span>
                )}
                <span className="font-mono text-[10px] text-nv-ink-muted">
                  ({sec.longCount}L/{sec.shortCount}S)
                </span>
                {avgG !== null && (
                  <span
                    className={`font-mono text-[10px] font-bold ${
                      avgG >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {avgG >= 0 ? '+' : ''}
                    {avgG.toFixed(1)}%
                  </span>
                )}
                {(() => {
                  const secOpt = optionHitRates.bySector.get(sec.sector);
                  if (!secOpt || secOpt.total === 0) return null;
                  return (
                    <span
                      title={`${sec.sector} Option Hit Rates (${secOpt.total} F&O): ${targetThresholds[0]}%=${secOpt.p1}%, ${targetThresholds[1]}%=${secOpt.p2}%, ${targetThresholds[2]}%=${secOpt.p3}%`}
                      className="font-mono text-[9.5px] px-1 rounded bg-sky-500/15 text-sky-300"
                    >
                      {targetThresholds[0]}%:{secOpt.p1}%
                    </span>
                  );
                })()}
              </button>
            );
          })}
        </div>
      )}

      {/* Mode Tabs + Star Filters */}
      <div className="px-4 py-2.5 bg-nv-surface-2/40 border-b border-nv-border flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border">
          <button
            type="button"
            onClick={() => setMode('ORB')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
              mode === 'ORB'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Intraday 15m ORB (5/6/7★)
          </button>
          <button
            type="button"
            onClick={() => setMode('BTST')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
              mode === 'BTST'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            BTST / STBT (Provisional &amp; Final /9)
          </button>
          <button
            type="button"
            data-testid="altron-btst-review-tab"
            onClick={() => setMode('BTST_REVIEW')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
              mode === 'BTST_REVIEW'
                ? 'bg-emerald-500 text-slate-950 font-bold'
                : 'text-emerald-400 hover:bg-emerald-500/15'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Prev-Day BTST Review
          </button>
          <button
            type="button"
            data-testid="altron-quant-journal-tab"
            onClick={() => setMode('QUANT_JOURNAL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
              mode === 'QUANT_JOURNAL'
                ? 'bg-sky-500 text-slate-950 font-bold'
                : 'text-sky-400 hover:bg-sky-500/15'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Daily Quant Journal
          </button>
          <button
            type="button"
            data-testid="altron-expiry-history-tab"
            onClick={() => setMode('EXPIRY_HISTORY')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
              mode === 'EXPIRY_HISTORY'
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'text-amber-400 hover:bg-amber-500/15'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Expiry History (DB)
          </button>
        </div>

        {mode === 'ORB' ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {([0, 5, 6, 7] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setMinOrbStars(st)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    minOrbStars === st
                      ? 'bg-nv-accent/20 text-nv-accent font-bold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {st === 0 ? 'All' : st === 7 ? '7★ Only' : `${st}★+`}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'LONG', 'SHORT'] as const).map((sd) => (
                <button
                  key={sd}
                  type="button"
                  onClick={() => setOrbSideFilter(sd)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    orbSideFilter === sd
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sd}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={only2ndCloseOrEntry}
                onChange={(e) => setOnly2ndCloseOrEntry(e.target.checked)}
                className="accent-nv-accent"
              />
              2nd Close / Entry only
            </label>

            <select
              aria-label="Entry Session Cutoff (IST)"
              title="Filter intraday breakouts by IST entry time (default < 13:30 IST avoids low-runway late traps)"
              value={sessionCutoff}
              onChange={(e) => setSessionCutoff(normalizeSessionCutoff(e.target.value, '13:30'))}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink text-[11px] font-mono cursor-pointer"
            >
              {SESSION_CUTOFF_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Cutoff: {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by VGM Grade"
              value={vgmGradeFilter}
              onChange={(e) => setVgmGradeFilter(e.target.value as 'ALL' | 'A' | 'AB')}
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">VGM: All Grades</option>
              <option value="A">VGM: Grade A</option>
              <option value="AB">VGM: Grade A/B</option>
            </select>

            <select
              aria-label="Sort ORB results"
              value={orbSortBy}
              onChange={(e) => setOrbSortBy(e.target.value as 'STARS' | 'VGM' | 'GAIN')}
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="STARS">Sort: Stars</option>
              <option value="VGM">Sort: VGM Score</option>
              <option value="GAIN">Sort: Gain Since Entry</option>
            </select>

            <select
              aria-label="Filter by Sector RRG Quadrant"
              value={rrgFilter}
              onChange={(e) => setRrgFilter(e.target.value as 'ALL' | RrgQuadrant)}
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">RRG: All Quadrants</option>
              <option value="LEADING">RRG: Leading</option>
              <option value="IMPROVING">RRG: Improving</option>
              <option value="WEAKENING">RRG: Weakening</option>
              <option value="LAGGING">RRG: Lagging</option>
            </select>

            <select
              aria-label="Filter by Live OI Buildup"
              value={oiFilter}
              onChange={(e) =>
                setOiFilter(
                  e.target.value as
                    | 'ALL'
                    | 'LONG_BUILDUP'
                    | 'SHORT_BUILDUP'
                    | 'SHORT_COVERING'
                    | 'LONG_UNWINDING'
                )
              }
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">OI: All</option>
              <option value="LONG_BUILDUP">Long Buildup</option>
              <option value="SHORT_BUILDUP">Short Buildup</option>
              <option value="SHORT_COVERING">Short Covering</option>
              <option value="LONG_UNWINDING">Long Unwinding</option>
            </select>

            <button
              type="button"
              onClick={() => setViewLayout((v) => (v === 'FLAT' ? 'SECTORAL' : 'FLAT'))}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded border text-[11px] font-semibold cursor-pointer ${
                viewLayout === 'SECTORAL'
                  ? 'bg-sky-500/15 text-sky-400 border-sky-400/50'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              <Layers className="w-3 h-3" />
              {viewLayout === 'SECTORAL' ? 'Grouped by Sector' : 'Flat Table'}
            </button>
          </div>
        ) : mode === 'BTST' ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {([0, 6, 7, 8, 9] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setMinBtstStars(st)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    minBtstStars === st
                      ? 'bg-nv-accent/20 text-nv-accent font-bold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {st === 0 ? 'All' : st === 9 ? '9★' : `${st}★+`}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'BTST', 'STBT'] as const).map((sd) => (
                <button
                  key={sd}
                  type="button"
                  onClick={() => setBtstSideFilter(sd)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    btstSideFilter === sd
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sd}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'PROVISIONAL', 'FINAL'] as const).map((stg) => (
                <button
                  key={stg}
                  type="button"
                  onClick={() => setBtstStageFilter(stg)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    btstStageFilter === stg
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {stg}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideBlocked}
                onChange={(e) => setHideBlocked(e.target.checked)}
                className="accent-nv-accent"
              />
              Hide Blocked
            </label>
          </div>
        ) : null}

        {mode === 'BTST_REVIEW' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={reviewTargetDate || reviewData?.alertDate || ''}
              onChange={(e) => setReviewTargetDate(e.target.value)}
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink"
              title="Previous Trading Day Alert Date"
            >
              {(reviewData?.availableDates ?? []).length === 0 ? (
                <option value="">Prev Trading Day</option>
              ) : (
                reviewData!.availableDates.map((d) => (
                  <option key={d} value={d}>
                    Alert: {d}
                  </option>
                ))
              )}
            </select>

            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {([6, 7, 8] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setReviewMinStars(st)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    reviewMinStars === st
                      ? 'bg-emerald-500/20 text-emerald-300 font-bold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {st}★+
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'BTST', 'STBT'] as const).map((sd) => (
                <button
                  key={sd}
                  type="button"
                  onClick={() => setReviewSideFilter(sd)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    reviewSideFilter === sd
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sd}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-ink-muted">
              Cost%:
              <input
                type="number"
                step="0.05"
                min="0"
                max="2"
                value={reviewCostPct}
                onChange={(e) => setReviewCostPct(Number(e.target.value) || 0)}
                className="w-14 h-7 px-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink text-[11px]"
              />
            </label>

            <button
              type="button"
              onClick={() => void loadBtstReview()}
              disabled={reviewLoading}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:border-emerald-500/40 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${reviewLoading ? 'animate-spin' : ''}`} />
              {reviewLoading ? 'Loading...' : 'Refresh Review'}
            </button>
          </div>
        )}
      </div>

      {(scanError || tgStatus) && (
        <div className="px-4 py-1.5 bg-nv-canvas border-b border-nv-border text-xs flex items-center justify-between">
          <span className={scanError ? 'text-nv-negative' : 'text-nv-positive'}>
            {scanError || tgStatus}
          </span>
        </div>
      )}

      {/* Results Table */}
      <div className="overflow-x-auto">
        {mode === 'EXPIRY_HISTORY' ? (
          <AltronExpiryHistoryPanel
            brokerConfig={brokerConfig}
            onInspectStock={onInspectStock}
            onOpenChart={onOpenChart}
          />
        ) : mode === 'QUANT_JOURNAL' ? (
          <AltronQuantJournalPanel
            stocks={stocks}
            brokerConfig={brokerConfig}
            onInspectStock={onInspectStock}
            onOpenChart={onOpenChart}
          />
        ) : mode === 'BTST_REVIEW' ? (
          <div className="p-4 space-y-3">
            {reviewError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {reviewError}
              </div>
            )}
            {reviewLoading && !reviewData ? (
              <div className="p-10 text-center text-xs text-nv-ink-muted flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                Evaluating previous-day BTST/STBT alerts against next-morning 15m bars...
              </div>
            ) : reviewData ? (
              <>
                {/* Summary KPI Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
                  <div>
                    Alert Date: <strong className="text-nv-ink font-mono">{reviewData.alertDate}</strong>
                    {' → '}
                    Outcome Session:{' '}
                    <strong className="text-nv-ink font-mono">
                      {reviewData.outcomeDate ?? 'Pending Next Open'}
                    </strong>
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10px]">
                      Source: {reviewData.source}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    {reviewData.summary.byStarTier.map((t) => (
                      <span
                        key={t.bucket}
                        className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10.5px]"
                      >
                        {t.bucket}: {t.winRatePct}% WR ({t.avgNetPct >= 0 ? '+' : ''}
                        {t.avgNetPct}%, n={t.count})
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">Alerts</div>
                    <div className="font-mono font-bold text-nv-ink">
                      {reviewData.summary.totalAlerts}
                      <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                        ({reviewData.summary.evaluatedCount} eval)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">09:45 Win Rate</div>
                    <div className="font-mono font-bold text-emerald-400">
                      {reviewData.summary.winRatePct}%
                      <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                        (Open {reviewData.summary.openGapWinRatePct}%)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">Avg Open Gap</div>
                    <div
                      className={`font-mono font-bold ${
                        reviewData.summary.avgOpenGapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {reviewData.summary.avgOpenGapPct >= 0 ? '+' : ''}
                      {reviewData.summary.avgOpenGapPct}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">Avg 09:45 Net</div>
                    <div
                      className={`font-mono font-bold ${
                        reviewData.summary.avg0945NetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {reviewData.summary.avg0945NetPct >= 0 ? '+' : ''}
                      {reviewData.summary.avg0945NetPct}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">Avg MFE / MAE</div>
                    <div className="font-mono font-bold text-nv-ink">
                      <span className="text-emerald-400">+{reviewData.summary.avgMfePct}%</span> /{' '}
                      <span className="text-rose-400">{reviewData.summary.avgMaePct}%</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                    <div className="text-[10px] uppercase text-nv-ink-muted">Profit Factor</div>
                    <div className="font-mono font-bold text-nv-ink">
                      {reviewData.summary.profitFactor ?? '—'}
                    </div>
                  </div>
                </div>

                {/* Review Table */}
                <table className="w-full text-left border-collapse text-xs border border-nv-border rounded-lg overflow-hidden">
                  <thead className="bg-nv-chrome border-b border-nv-border text-[10.5px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="px-3 py-2">Ticker</th>
                      <th className="px-2 py-2">Side</th>
                      <th className="px-2 py-2 text-center">Score</th>
                      <th className="px-2 py-2 text-right">Alert Close</th>
                      <th className="px-2 py-2 text-right">Open Gap</th>
                      <th className="px-2 py-2 text-right">09:30 Held</th>
                      <th className="px-2 py-2 text-right">09:45 Exit (Net)</th>
                      <th className="px-2 py-2 text-right">MFE / MAE</th>
                      <th className="px-2 py-2">Outcome</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {reviewData.rows
                      .filter(
                        (r) => reviewSideFilter === 'ALL' || r.side === reviewSideFilter
                      )
                      .map((r) => (
                        <tr key={`${r.ticker}-${r.side}`} className="hover:bg-nv-canvas/50">
                          <td className="px-3 py-2">
                            <div className="font-mono font-bold text-nv-ink">{r.ticker}</div>
                            <div className="text-[10px] text-nv-ink-muted">{r.sector}</div>
                          </td>
                          <td className="px-2 py-2 font-mono">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                r.side === 'BTST'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {r.side}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold">
                            {r.score}/9 ★
                          </td>
                          <td className="px-2 py-2 text-right font-mono">
                            ₹{r.alertPrice.toFixed(2)}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-mono font-semibold ${
                              (r.openGapPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {r.openGapPct !== null
                              ? `${r.openGapPct >= 0 ? '+' : ''}${r.openGapPct}%`
                              : '—'}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-mono ${
                              (r.chk0930Pct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {r.chk0930Pct !== null
                              ? `${r.chk0930Pct >= 0 ? '+' : ''}${r.chk0930Pct}%`
                              : '—'}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-mono font-bold ${
                              (r.exit0945NetPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {r.exit0945NetPct !== null
                              ? `${r.exit0945NetPct >= 0 ? '+' : ''}${r.exit0945NetPct}%`
                              : '—'}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-[11px]">
                            {r.mfePct !== null ? (
                              <>
                                <span className="text-emerald-400">+{r.mfePct}%</span> /{' '}
                                <span className="text-rose-400">{r.maePct}%</span>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-2 py-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                                r.outcomeStatus === 'WIN'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : r.outcomeStatus === 'STOPPED_OUT'
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : r.outcomeStatus === 'GAP_FADED'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : r.outcomeStatus === 'PENDING'
                                        ? 'bg-slate-500/20 text-slate-300'
                                        : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {r.outcomeStatus}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onInspectStock(r.ticker)}
                                className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                                title="Inspect Stock"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {onOpenChart && (
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(r.ticker)}
                                  className="p-1 rounded bg-nv-canvas border border-nv-border text-sky-400 hover:bg-sky-500/15 cursor-pointer"
                                  title="Open Chart"
                                >
                                  <CandlestickChart className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </>
            ) : null}
          </div>
        ) : isScanning && rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-nv-ink-muted flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
            Evaluating 15m MTF, Same-Slot Volume, Confluence Zones &amp; BTST/STBT stars across {targetStocks.length} stocks...
          </div>
        ) : mode === 'ORB' ? (
          <>
          {optionTelemetryDiag && (!optionTelemetryDiag.hasLiveBroker || (optionTelemetryDiag.lastError && Object.keys(optionTelemetryMap).length === 0)) && (
            <div className="px-4 py-1.5 bg-amber-500/10 border-b border-amber-500/25 text-[11px] text-amber-300 font-mono">
              ATM CE/PE Telemetry: {optionTelemetryDiag.lastError || 'Connect Upstox/Fyers/Dhan in Live Feed to load live option prices & 10%/20%/30% checks.'}
            </div>
          )}
          {optionHitRates.eligibleCount > 0 && (
            <div className="px-4 py-1.5 bg-sky-500/5 border-b border-nv-border text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 text-nv-ink-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-nv-ink">
                  Dynamic Hit Rates ({optionHitRates.loadedCount}/{optionHitRates.eligibleCount} F&amp;O):
                </span>
                <span className="text-emerald-400 font-bold">
                  {targetThresholds[0]}%: {optionHitRates.combined.h1}/{optionHitRates.combined.total} ({optionHitRates.combined.p1}%)
                </span>
                <span className="text-emerald-400 font-bold">
                  {targetThresholds[1]}%: {optionHitRates.combined.h2}/{optionHitRates.combined.total} ({optionHitRates.combined.p2}%)
                </span>
                <span className="text-emerald-400 font-bold">
                  {targetThresholds[2]}%: {optionHitRates.combined.h3}/{optionHitRates.combined.total} ({optionHitRates.combined.p3}%)
                </span>
                {optionHitRates.ce.total > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                    CE({optionHitRates.ce.total}): {optionHitRates.ce.p1}/{optionHitRates.ce.p2}/{optionHitRates.ce.p3}%
                  </span>
                )}
                {optionHitRates.pe.total > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">
                    PE({optionHitRates.pe.total}): {optionHitRates.pe.p1}/{optionHitRates.pe.p2}/{optionHitRates.pe.p3}%
                  </span>
                )}
                {optionHitRates.loadedCount > 0 && (
                  <span className="text-[10px] text-nv-ink-muted">
                    Max +{optionHitRates.combined.avgMaxGainPct.toFixed(1)}% · Close{' '}
                    <span
                      className={
                        optionHitRates.combined.avgDayClosePct >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }
                    >
                      {optionHitRates.combined.avgDayClosePct >= 0 ? '+' : ''}
                      {optionHitRates.combined.avgDayClosePct.toFixed(1)}%
                    </span>{' '}
                    (WR {optionHitRates.combined.dayCloseWinRatePct}%)
                  </span>
                )}
              </div>
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    [5, 15, 25],
                    [10, 20, 30],
                    [15, 30, 50],
                  ] as Array<[number, number, number]>
                ).map((preset) => {
                  const active =
                    targetThresholds[0] === preset[0] &&
                    targetThresholds[1] === preset[1] &&
                    targetThresholds[2] === preset[2];
                  return (
                    <button
                      key={preset.join('/')}
                      type="button"
                      onClick={() => setTargetThresholds(preset)}
                      className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/50 font-bold'
                          : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      {preset.join('/')}%
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-nv-chrome border-b border-nv-border text-[10.5px] uppercase text-nv-ink-muted">
              <tr>
                <th className="px-3 py-2">Ticker &amp; Sector RRG</th>
                <th className="px-2 py-2 text-center">VGM</th>
                <th className="px-2 py-2 text-right">CMP</th>
                <th className="px-2 py-2 text-right">Since Entry</th>
                <th className="px-2 py-2">C1 / C2 Candles</th>
                <th className="px-2 py-2">Live OI</th>
                <th className="px-2 py-2">Side</th>
                <th className="px-2 py-2 text-center">Stars</th>
                <th className="px-2 py-2">ORB State</th>
                <th className="px-2 py-2 text-right bg-sky-500/5" title="Authentic ATM CE (LONG) or ATM PE (SHORT) close price at the 2nd candle close outside 15m ORB (strike pinned to 2nd-close spot)">
                  CE/PE @ 2nd Close
                </th>
                <th className="px-1.5 py-2 text-center bg-sky-500/5" title={`Checkmarked if CE/PE premium reached ≥+${targetThresholds[0]}% strictly after 2nd close on the same trading day`}>
                  {targetThresholds[0]}%
                </th>
                <th className="px-1.5 py-2 text-center bg-sky-500/5" title={`Checkmarked if CE/PE premium reached ≥+${targetThresholds[1]}% strictly after 2nd close on the same trading day`}>
                  {targetThresholds[1]}%
                </th>
                <th className="px-1.5 py-2 text-center bg-sky-500/5" title={`Checkmarked if CE/PE premium reached ≥+${targetThresholds[2]}% strictly after 2nd close on the same trading day`}>
                  {targetThresholds[2]}%
                </th>
                <th className="px-2 py-2 text-right bg-sky-500/5" title="CE/PE closing price for that same trading day (or live LTP during market hours)">
                  Day Close CE/PE
                </th>
                <th className="px-2 py-2 text-right">SL / T1</th>
                <th className="px-2 py-2">Missing Checks</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {orbFiltered.length === 0 ? (
                <tr>
                  <td colSpan={17} className="px-4 py-8 text-center text-nv-ink-subtle space-y-2">
                    <div>
                      No {minOrbStars > 0 ? `${minOrbStars}★+ ` : ''}15m ORB setups match your current filters
                      {rows.length > 0 ? ` (${rows.length} stocks scanned so far).` : '.'}
                    </div>
                    {rows.length > 0 && (minOrbStars > 0 || orbSideFilter !== 'ALL' || only2ndCloseOrEntry) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMinOrbStars(0);
                          setOrbSideFilter('ALL');
                          setOnly2ndCloseOrEntry(false);
                        }}
                        className="px-3 py-1 rounded-md bg-sky-500/15 text-sky-400 border border-sky-400/40 text-xs font-semibold hover:bg-sky-500/25 cursor-pointer"
                      >
                        Show All {rows.length} Scanned Stocks
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                (viewLayout === 'SECTORAL'
                  ? sectoralSummary.flatMap((sec) => sec.rows)
                  : orbFiltered
                ).map((r) => {
                  const expanded = expandedTicker === r.ticker;
                  const live = getLiveRowStats(r);
                  const rrg = sectorRrgMap.get(r.sector);
                  const oiInfo = liveOiMap[r.ticker];
                  const c1 = r.candleTelemetry?.candle1;
                  const c2 = r.candleTelemetry?.candle2;
                  return (
                    <React.Fragment key={r.ticker}>
                      <tr
                        onClick={() => setExpandedTicker(expanded ? null : r.ticker)}
                        className="hover:bg-nv-surface-hover/60 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-nv-ink-subtle" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle" />
                            )}
                            <span>{r.ticker}</span>
                            <span className="text-[10px] font-normal text-nv-ink-subtle">
                              {r.sector}
                            </span>
                            {rrg && (
                              <span
                                className={`px-1 py-0.5 rounded text-[9px] font-bold uppercase ${
                                  rrg === 'LEADING'
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : rrg === 'IMPROVING'
                                    ? 'bg-sky-500/15 text-sky-400'
                                    : rrg === 'WEAKENING'
                                    ? 'bg-amber-500/15 text-amber-400'
                                    : 'bg-rose-500/15 text-rose-400'
                                }`}
                              >
                                {rrg}
                              </span>
                            )}
                            {(() => {
                              const tf = technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase());
                              if (!tf) return null;
                              const tip = tf.fundamentalPassed
                                ? `Quality Passed (${tf.fundamentalScore}/100): ${tf.fundamentalReasons.join(', ')}`
                                : `Filtered (${tf.fundamentalScore}/100): ${tf.fundamentalBlockers.join(', ')}`;
                              return (
                                <span
                                  title={tip}
                                  className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold ${
                                    tf.fundamentalPassed
                                      ? 'bg-emerald-500/15 text-emerald-400'
                                      : 'bg-rose-500/15 text-rose-400'
                                  }`}
                                >
                                  TF {tf.fundamentalScore}
                                </span>
                              );
                            })()}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                              live.vgmGrade === 'A'
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/35'
                                : live.vgmGrade === 'B'
                                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35'
                                : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                            }`}
                          >
                            {live.vgmScore}·{live.vgmGrade}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right font-mono num text-nv-ink">
                          ₹{live.liveCmp.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono num">
                          {live.gainPct !== null ? (
                            <div>
                              <span
                                className={`font-bold ${
                                  live.gainPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {live.gainPct >= 0 ? '+' : ''}
                                {live.gainPct.toFixed(2)}%
                              </span>
                              {live.rMultiple !== null && (
                                <span className="ml-1 text-[10px] text-nv-ink-muted">
                                  ({live.rMultiple >= 0 ? '+' : ''}
                                  {live.rMultiple.toFixed(1)}R)
                                </span>
                              )}
                              {r.entry && (
                                <div className="text-[9.5px] text-nv-ink-subtle">
                                  E ₹{r.entry.toFixed(1)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 font-mono text-[10px]">
                          {c1 && c2 ? (
                            <div>
                              <div className="text-nv-ink-2">
                                C1: {c1.rangePct.toFixed(2)}% ({c1.bodyPct}%b)
                              </div>
                              <div className="text-sky-400 font-semibold">
                                C2: {c2.rangePct.toFixed(2)}% ({c2.bodyPct}%b)
                              </div>
                              {c2.orbDistPct !== null && (
                                <div
                                  className={
                                    c2.orbDistPct >= 0
                                      ? 'text-emerald-400 font-semibold'
                                      : 'text-rose-400 font-semibold'
                                  }
                                  title={`C2 closed ${c2.orbDistInr !== null ? `${c2.orbDistInr >= 0 ? '+' : ''}₹${c2.orbDistInr}` : ''} (${c2.orbDistPct >= 0 ? '+' : ''}${c2.orbDistPct}%) vs 15m ${r.orbSide === 'LONG' ? 'ORH' : 'ORL'}${r.candleTelemetry?.c2OrbWidthMultiple !== null && r.candleTelemetry?.c2OrbWidthMultiple !== undefined ? ` · ${r.candleTelemetry.c2OrbWidthMultiple}x ORB` : ''}`}
                                >
                                  vs {r.orbSide === 'LONG' ? 'ORH' : 'ORL'}:{' '}
                                  {c2.orbDistPct >= 0 ? '+' : ''}
                                  {c2.orbDistPct.toFixed(2)}%
                                  {r.candleTelemetry?.cmpOrbDistPct !== null &&
                                    r.candleTelemetry?.cmpOrbDistPct !== undefined && (
                                      <span className="text-nv-ink-muted font-normal">
                                        {' '}
                                        (CMP {r.candleTelemetry.cmpOrbDistPct >= 0 ? '+' : ''}
                                        {r.candleTelemetry.cmpOrbDistPct.toFixed(2)}%)
                                      </span>
                                    )}
                                </div>
                              )}
                            </div>
                          ) : r.candleTelemetry?.cmpOrbDistPct !== null &&
                            r.candleTelemetry?.cmpOrbDistPct !== undefined ? (
                            <div
                              className={
                                r.candleTelemetry.cmpOrbDistPct >= 0
                                  ? 'text-emerald-400'
                                  : 'text-nv-ink-muted'
                              }
                            >
                              CMP vs {r.orbSide === 'LONG' ? 'ORH' : 'ORL'}:{' '}
                              {r.candleTelemetry.cmpOrbDistPct >= 0 ? '+' : ''}
                              {r.candleTelemetry.cmpOrbDistPct.toFixed(2)}%
                            </div>
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 font-mono text-[10px]">
                          {oiInfo ? (
                            <div>
                              <span
                                className={`font-bold ${
                                  oiInfo.buildup === 'LONG_BUILDUP' || oiInfo.buildup === 'SHORT_COVERING'
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {oiInfo.buildup.replace('_', ' ')}
                              </span>
                              <div className="text-nv-ink-muted">
                                {oiInfo.oiChangePct >= 0 ? '+' : ''}
                                {oiInfo.oiChangePct.toFixed(1)}% · PCR {oiInfo.pcr ?? '—'}
                              </div>
                            </div>
                          ) : (
                            <span className="text-nv-ink-subtle">
                              {isNiftyFnoTicker(r.ticker) ? 'F&O (Click Load OI)' : 'Cash'}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 font-mono">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                              r.orbSide === 'LONG'
                                ? 'bg-nv-positive/15 text-nv-positive'
                                : 'bg-nv-negative/15 text-nv-negative'
                            }`}
                          >
                            {r.orbSide}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-center font-mono num">
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                              r.orbStars >= 7
                                ? 'bg-nv-positive/20 text-nv-positive border border-nv-positive/40'
                                : r.orbStars >= 5
                                ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/35'
                                : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                            }`}
                          >
                            {r.orbStars}/7 ★
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[11px]">
                          <div className="space-y-0.5">
                            <span
                              className={`px-1.5 py-0.5 rounded inline-block ${
                                r.orbSignalState === 'ENTRY'
                                  ? 'bg-nv-positive/20 text-nv-positive font-semibold'
                                  : r.orbSignalState === '2ND_CLOSE'
                                  ? 'bg-nv-info/20 text-nv-info font-semibold'
                                  : r.orbSignalState === 'FAILED_BO'
                                  ? 'bg-rose-500/15 text-rose-400 font-semibold'
                                  : 'bg-nv-canvas text-nv-ink-muted'
                              }`}
                            >
                              {r.orbSignalState}
                              {r.last2CloseTimeIst ? ` @ ${r.last2CloseTimeIst}` : ''}
                            </span>
                            {r.last2CloseTimeIst && (() => {
                              const sw = getSessionWindowMeta(r.last2CloseTimeIst);
                              const btstWatch = isBtstWatchCandidate({ timeIst: r.last2CloseTimeIst, stars: r.orbStars, minStars: 6 });
                              if (btstWatch) {
                                return (
                                  <div
                                    className="text-[9.5px] font-semibold text-indigo-700 dark:text-indigo-300"
                                    title="14:30+ high-conviction (6★+) breakout promoted to BTST Watch instead of intraday entry."
                                  >
                                    ★ BTST Watch · {sw.runwayLabel}
                                  </div>
                                );
                              }
                              if (sw.isLateSession) {
                                return (
                                  <div
                                    className="text-[9.5px] font-semibold text-amber-700 dark:text-amber-300"
                                    title={`Low intraday runway (${sw.runwayLabel}). Suggested scalp ladder: ${sw.recommendedTargetsPct.join('/')}%`}
                                  >
                                    Late · {sw.runwayLabel}
                                  </div>
                                );
                              }
                              if (sw.bucket === 'MIDDAY') {
                                return (
                                  <div
                                    className="text-[9px] text-nv-ink-subtle"
                                    title={`Midday scalp window — compressed targets: ${sw.recommendedTargetsPct.join('/')}%`}
                                  >
                                    Scalp {sw.recommendedTargetsPct.join('/')}%
                                  </div>
                                );
                              }
                              return null;
                            })()}
                            {r.reversalFlag && (
                              <div className="text-[9.5px] text-amber-400 font-semibold">
                                ↺ {r.reversalFlag}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono num text-[11px] bg-sky-500/5">
                          {(() => {
                            const opt = optionTelemetryMap[makeOptionTelemetryKey(r)];
                            if (!opt || opt.entryOptionPrice === null || opt.entryOptionPrice <= 0) {
                              const eligible =
                                r.orbSignalState === 'ENTRY' ||
                                r.orbSignalState === '2ND_CLOSE' ||
                                r.orbSignalState === 'FAILED_BO';
                              if (!eligible) return null;
                              const isRateLimited = Boolean(optionTelemetryDiag?.lastError?.includes('429'));
                              return (
                                <span
                                  className="text-[10px] font-mono text-amber-700 dark:text-amber-300/80"
                                  title={
                                    isRateLimited
                                      ? 'Broker rate limit (HTTP 429) — retry shortly or refresh after cooldown.'
                                      : 'Option quote not yet loaded for this setup.'
                                  }
                                >
                                  {isRateLimited ? '429' : '—'}
                                </span>
                              );
                            }
                            return (
                              <div
                                title={`${opt.tradingSymbol ?? `${opt.ticker} ${opt.strike} ${opt.optionType}`} (${opt.expiry}) · 2nd Close ${opt.secondCloseDateIst} ${opt.secondCloseTimeIst} IST @ Spot ₹${opt.secondCloseSpotPrice.toFixed(2)} · Max after close ₹${opt.maxSameDayHighAfter?.toFixed(2) ?? '—'} (+${opt.maxSameDayGainPct?.toFixed(1) ?? '0'}%) · ${opt.dataSource ?? ''}`}
                              >
                                <div
                                  className={`font-bold ${
                                    opt.optionType === 'CE' ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  ₹{opt.entryOptionPrice.toFixed(2)}
                                </div>
                                <div className="text-[9.5px] text-nv-ink-subtle">
                                  {opt.strike} {opt.optionType} · @{opt.secondCloseTimeIst}
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-1.5 py-2 text-center font-bold text-emerald-400 bg-sky-500/5">
                          {(() => {
                            const opt = optionTelemetryMap[makeOptionTelemetryKey(r)];
                            return opt && opt.entryOptionPrice && (opt.maxSameDayGainPct ?? -Infinity) >= targetThresholds[0] ? '✓' : '';
                          })()}
                        </td>
                        <td className="px-1.5 py-2 text-center font-bold text-emerald-400 bg-sky-500/5">
                          {(() => {
                            const opt = optionTelemetryMap[makeOptionTelemetryKey(r)];
                            return opt && opt.entryOptionPrice && (opt.maxSameDayGainPct ?? -Infinity) >= targetThresholds[1] ? '✓' : '';
                          })()}
                        </td>
                        <td className="px-1.5 py-2 text-center font-bold text-emerald-400 bg-sky-500/5">
                          {(() => {
                            const opt = optionTelemetryMap[makeOptionTelemetryKey(r)];
                            return opt && opt.entryOptionPrice && (opt.maxSameDayGainPct ?? -Infinity) >= targetThresholds[2] ? '✓' : '';
                          })()}
                        </td>
                        <td className="px-2 py-2 text-right font-mono num text-[11px] bg-sky-500/5">
                          {(() => {
                            const opt = optionTelemetryMap[makeOptionTelemetryKey(r)];
                            if (!opt || opt.dayClosePrice === null || opt.dayClosePrice <= 0) {
                              return null;
                            }
                            const pct = opt.dayCloseGainPct ?? 0;
                            return (
                              <div
                                title={`Day Close (${opt.secondCloseDateIst} ${opt.dayCloseTimeIst ?? ''}) · ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% vs 2nd close ₹${opt.entryOptionPrice?.toFixed(2) ?? '—'}`}
                              >
                                <div className="font-bold text-nv-ink">
                                  ₹{opt.dayClosePrice.toFixed(2)}
                                  {opt.dayCloseIsLive && (
                                    <span className="ml-1 text-[8.5px] font-bold text-amber-400">
                                      LIVE
                                    </span>
                                  )}
                                </div>
                                <div
                                  className={`text-[9.5px] font-semibold ${
                                    pct > 0
                                      ? 'text-emerald-400'
                                      : pct < 0
                                      ? 'text-rose-400'
                                      : 'text-nv-ink-subtle'
                                  }`}
                                >
                                  {pct >= 0 ? '+' : ''}
                                  {pct.toFixed(1)}%
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-2 py-2 text-right font-mono num text-[11px] text-nv-ink-2">
                          {r.sl ? `SL ₹${r.sl.toFixed(1)}` : '—'}
                          {r.tp1 ? ` → T1 ₹${r.tp1.toFixed(1)}` : ''}
                        </td>
                        <td className="px-2 py-2 text-[10.5px] font-mono text-nv-ink-subtle">
                          {r.orbMissing.length === 0 ? (
                            <span className="text-nv-positive">All 7 Passed</span>
                          ) : (
                            r.orbMissing.join(', ')
                          )}
                        </td>
                        <td
                          className="px-3 py-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const tf = technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase());
                                const entryPx = r.entry ?? live.liveCmp;
                                const activeBroker =
                                  brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
                                    ? brokerConfig
                                    : getActiveBrokerConfig();
                                void authFetch('/api/algo/techno-funda-autopilot', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    mode: 'PAPER',
                                    strategyMode: 'ORB_15M',
                                    productType: 'INTRADAY',
                                    brokerConfig: activeBroker,
                                    candidates: [
                                      {
                                        ...buildAutopilotCandidatePayload(
                                          r,
                                          entryPx,
                                          live.liveCmp,
                                          tf,
                                          technoFundaPreset
                                        ),
                                        strategyMode: 'ORB_15M',
                                      },
                                    ],
                                  }),
                                })
                                  .then((res) => res.json())
                                  .then((json: { ok?: boolean; processed?: Array<{ status: string; reason: string }>; error?: string }) => {
                                    if (!json.ok) {
                                      setAutoPilotStatus(`Paper Algo (${r.ticker}): ${json.error || 'Failed'}`);
                                      return;
                                    }
                                    const first = json.processed?.[0];
                                    setAutoPilotStatus(
                                      first
                                        ? `Paper Algo (${r.ticker}): ${first.status} — ${first.reason}`
                                        : `Paper Algo (${r.ticker}): Dispatched to Algo Execution tab.`
                                    );
                                  })
                                  .catch(() => setAutoPilotStatus(`Paper Algo (${r.ticker}): Network error.`));
                              }}
                              title="Send to Paper Algo (Algo Execution Audit Log)"
                              className="p-1 rounded hover:bg-nv-canvas text-amber-400 cursor-pointer"
                            >
                              <Zap className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const entryPx = r.entry ?? live.liveCmp;
                                const slPx = r.sl ?? Number((entryPx * 0.975).toFixed(2));
                                const sizing = computePositionSize({
                                  entryPrice: entryPx,
                                  stopLossPrice: slPx,
                                });
                                addLiveTrackedTrade({
                                  ticker: r.ticker,
                                  side: r.orbSide,
                                  qty: sizing?.equityQty ?? 10,
                                  entryPrice: entryPx,
                                  stopLoss: slPx,
                                  target1: r.tp1,
                                  target2: r.tp2,
                                  target3: r.tp3,
                                  setupTag: `${BRAND.engines.orb.name} ${r.orbStars}/7 ORB`,
                                });
                                setTgStatus(`Tracked ${r.ticker} (${sizing?.equityQty ?? 10} sh) in Live Journal.`);
                              }}
                              title="1-Click Track Trade in Live Journal"
                              className="p-1 rounded hover:bg-nv-canvas text-emerald-400 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={() => onOpenChart(r.ticker)}
                                title="Open in Supercharts"
                                className="p-1 rounded hover:bg-nv-canvas text-nv-accent cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onInspectStock(r.ticker)}
                              title="Inspect Stock"
                              className="p-1 rounded hover:bg-nv-canvas text-nv-ink-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-nv-canvas/70">
                          <td colSpan={17} className="px-4 py-3 space-y-3">
                            {/* Breakout Candle Anatomy Card */}
                            {r.candleTelemetry && (c1 || c2) && (
                              <div className="rounded-lg border border-sky-500/30 bg-nv-surface p-3 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-sky-400">
                                    1st &amp; 2nd Breakout Candle Anatomy
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2 font-mono">
                                    {r.candleTelemetry.orbWidthPct !== null && (
                                      <span className="text-nv-ink-muted">
                                        ORB Width: {r.candleTelemetry.orbWidthPct}%
                                      </span>
                                    )}
                                    {r.candleTelemetry.cmpOrbDistInr !== null &&
                                      r.candleTelemetry.cmpOrbDistPct !== null && (
                                        <span
                                          className={`px-2 py-0.5 rounded font-semibold ${
                                            r.candleTelemetry.cmpOrbDistPct >= 0
                                              ? 'bg-emerald-500/15 text-emerald-400'
                                              : 'bg-rose-500/15 text-rose-400'
                                          }`}
                                        >
                                          CMP vs 15m {r.orbSide === 'LONG' ? 'ORH' : 'ORL'}:{' '}
                                          {r.candleTelemetry.cmpOrbDistInr >= 0 ? '+' : ''}₹
                                          {r.candleTelemetry.cmpOrbDistInr} (
                                          {r.candleTelemetry.cmpOrbDistPct >= 0 ? '+' : ''}
                                          {r.candleTelemetry.cmpOrbDistPct}%)
                                          {r.candleTelemetry.cmpOrbWidthMultiple !== null &&
                                            ` · ${r.candleTelemetry.cmpOrbWidthMultiple}x ORB`}
                                        </span>
                                      )}
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        r.candleTelemetry.followThroughLabel === 'EXPANDING'
                                          ? 'bg-emerald-500/15 text-emerald-400'
                                          : r.candleTelemetry.followThroughLabel === 'WICKY_REJECTION'
                                          ? 'bg-rose-500/15 text-rose-400'
                                          : 'bg-sky-500/15 text-sky-400'
                                      }`}
                                    >
                                      {r.candleTelemetry.followThroughLabel}
                                    </span>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                                  {[
                                    { label: '1st Breakout Candle', info: c1 },
                                    { label: '2nd Confirmation Candle', info: c2 },
                                  ].map(
                                    (item) =>
                                      item.info && (
                                        <div
                                          key={item.label}
                                          className="rounded border border-nv-border bg-nv-canvas px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                                        >
                                          <div>
                                            <div className="font-semibold text-nv-ink">
                                              {item.label} ({item.info.timeIst} IST)
                                            </div>
                                            <div className="text-[10px] text-nv-ink-muted font-mono">
                                              Length: ₹{item.info.rangeInr} ({item.info.rangePct}%) ·{' '}
                                              {item.info.atrMultiple ?? '—'}x ATR
                                            </div>
                                            {item.info.orbDistInr !== null &&
                                              item.info.orbDistPct !== null && (
                                                <div
                                                  className={`text-[10px] font-mono font-semibold ${
                                                    item.info.orbDistInr >= 0
                                                      ? 'text-emerald-400'
                                                      : 'text-rose-400'
                                                  }`}
                                                >
                                                  Close vs 15m {r.orbSide === 'LONG' ? 'ORH' : 'ORL'}:{' '}
                                                  {item.info.orbDistInr >= 0 ? '+' : ''}₹
                                                  {item.info.orbDistInr} (
                                                  {item.info.orbDistPct >= 0 ? '+' : ''}
                                                  {item.info.orbDistPct}%)
                                                  {item.label.startsWith('2nd') &&
                                                    r.candleTelemetry?.c2OrbWidthMultiple !== null &&
                                                    r.candleTelemetry?.c2OrbWidthMultiple !==
                                                      undefined &&
                                                    ` · ${r.candleTelemetry.c2OrbWidthMultiple}x ORB`}
                                                </div>
                                              )}
                                          </div>
                                          <div className="text-right font-mono text-[10px]">
                                            <div className="text-emerald-400 font-bold">
                                              Body {item.info.bodyPct}% · CLV {item.info.clvPct}%
                                            </div>
                                            <div className="text-sky-400">
                                              Vol {item.info.volRatio ?? '—'}x avg
                                            </div>
                                          </div>
                                        </div>
                                      )
                                  )}
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                              {r.orbStarsDetail.map((st) => (
                                <div
                                  key={st.key}
                                  className={`rounded border p-2 text-[11px] ${
                                    st.passed
                                      ? 'border-nv-positive/35 bg-nv-positive/10'
                                      : 'border-nv-border bg-nv-surface'
                                  }`}
                                >
                                  <div className="flex items-center justify-between font-semibold">
                                    <span>{st.label}</span>
                                    {st.passed ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive" />
                                    ) : (
                                      <XCircle className="w-3.5 h-3.5 text-nv-negative" />
                                    )}
                                  </div>
                                  <div className="text-[10px] text-nv-ink-muted mt-0.5 truncate">
                                    {st.detail}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
          </>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-nv-chrome border-b border-nv-border text-[10.5px] uppercase text-nv-ink-muted">
              <tr>
                <th className="px-3 py-2">Ticker</th>
                <th className="px-2 py-2 text-center">VGM</th>
                <th className="px-2 py-2 text-right">CMP</th>
                <th className="px-2 py-2">Side</th>
                <th className="px-2 py-2 text-center">Score (/9)</th>
                <th className="px-2 py-2">Stage</th>
                <th className="px-2 py-2">Verdict</th>
                <th className="px-2 py-2">Tomorrow Plan / Missing</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {btstFiltered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-nv-ink-subtle space-y-2">
                    <div>
                      No {minBtstStars > 0 ? `${minBtstStars}★+/9 ` : ''}BTST/STBT setups match your filters
                      {rows.length > 0 ? ` (${rows.length} stocks scanned so far).` : '.'}
                    </div>
                    {rows.length > 0 && (minBtstStars > 0 || btstSideFilter !== 'ALL' || btstStageFilter !== 'ALL' || hideBlocked) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMinBtstStars(0);
                          setBtstSideFilter('ALL');
                          setBtstStageFilter('ALL');
                          setHideBlocked(false);
                        }}
                        className="px-3 py-1 rounded-md bg-sky-500/15 text-sky-400 border border-sky-400/40 text-xs font-semibold hover:bg-sky-500/25 cursor-pointer"
                      >
                        Show All {rows.length} Scanned Stocks
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                btstFiltered.map((r) => {
                  const bt = r.btst!;
                  const obj =
                    btstSideFilter === 'BTST'
                      ? bt.btst
                      : btstSideFilter === 'STBT'
                      ? bt.stbt
                      : bt.best;
                  const expanded = expandedTicker === r.ticker;
                  const live = getLiveRowStats(r);
                  return (
                    <React.Fragment key={r.ticker}>
                      <tr
                        onClick={() => setExpandedTicker(expanded ? null : r.ticker)}
                        className="hover:bg-nv-surface-hover/60 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          <div className="flex items-center gap-1.5">
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-nv-ink-subtle" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle" />
                            )}
                            <span>{r.ticker}</span>
                            {bt.intradayOpenWarning && (
                              <span
                                title="Intraday ORB trade active"
                                className="text-nv-warn text-[10px]"
                              >
                                <AlertTriangle className="w-3 h-3 inline" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                              live.vgmGrade === 'A'
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/35'
                                : live.vgmGrade === 'B'
                                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35'
                                : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                            }`}
                          >
                            {live.vgmScore}·{live.vgmGrade}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right font-mono num text-nv-ink">
                          ₹{live.liveCmp.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 font-mono">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                              obj.side === 'BTST'
                                ? 'bg-nv-positive/15 text-nv-positive'
                                : 'bg-nv-negative/15 text-nv-negative'
                            }`}
                          >
                            {obj.side}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-center font-mono num">
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                              obj.score >= 8
                                ? 'bg-nv-positive/20 text-nv-positive border border-nv-positive/40'
                                : obj.score >= 7
                                ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/35'
                                : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                            }`}
                          >
                            {obj.score}/9 ★
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[10.5px]">
                          <span
                            className={`px-1.5 py-0.5 rounded border ${
                              obj.stage === 'FINAL'
                                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-bold'
                                : obj.stage === 'PROVISIONAL'
                                ? 'bg-nv-info/15 text-nv-info border-nv-info/35'
                                : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                            }`}
                          >
                            {obj.stage}
                            {obj.provisionalTimeIst && obj.stage === 'PROVISIONAL'
                              ? ` (${obj.provisionalTimeIst})`
                              : ''}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[10.5px]">
                          <span
                            className={`px-1.5 py-0.5 rounded font-semibold ${
                              obj.verdict === 'CANDIDATE'
                                ? 'bg-nv-positive/20 text-nv-positive'
                                : obj.verdict === 'BLOCKED'
                                ? 'bg-nv-negative/20 text-nv-negative'
                                : 'bg-nv-canvas text-nv-ink-muted'
                            }`}
                          >
                            {obj.verdict}
                            {obj.blockReason ? `: ${obj.blockReason}` : ''}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-[10.5px] text-nv-ink-2">
                          <div>{obj.tomorrowPlan}</div>
                          {obj.missingLabels.length > 0 && (
                            <div className="font-mono text-[10px] text-nv-ink-subtle">
                              Missing: {obj.missingLabels.join(', ')}
                            </div>
                          )}
                        </td>
                        <td
                          className="px-3 py-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const tf = technoFundaGateMap.resultsByTicker.get(r.ticker.toUpperCase());
                                const entryPx = r.entry ?? live.liveCmp;
                                const activeBroker =
                                  brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
                                    ? brokerConfig
                                    : getActiveBrokerConfig();
                                void authFetch('/api/algo/techno-funda-autopilot', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    mode: 'PAPER',
                                    strategyMode: 'BTST_STBT',
                                    productType: 'NRML',
                                    brokerConfig: activeBroker,
                                    candidates: [
                                      {
                                        ...buildAutopilotCandidatePayload(
                                          r,
                                          entryPx,
                                          live.liveCmp,
                                          tf,
                                          technoFundaPreset
                                        ),
                                        strategyMode: 'BTST_STBT',
                                        side: r.btst?.best.side ?? 'BTST',
                                        btstScore: r.btst?.best.score ?? null,
                                      },
                                    ],
                                  }),
                                })
                                  .then((res) => res.json())
                                  .then((json: { ok?: boolean; processed?: Array<{ status: string; reason: string }>; error?: string }) => {
                                    if (!json.ok) {
                                      setAutoPilotStatus(`Paper Algo (${r.ticker}): ${json.error || 'Failed'}`);
                                      return;
                                    }
                                    const first = json.processed?.[0];
                                    setAutoPilotStatus(
                                      first
                                        ? `Paper Algo (${r.ticker}): ${first.status} — ${first.reason}`
                                        : `Paper Algo (${r.ticker}): Dispatched to Algo Execution tab.`
                                    );
                                  })
                                  .catch(() => setAutoPilotStatus(`Paper Algo (${r.ticker}): Network error.`));
                              }}
                              title="Send to Paper Algo (Algo Execution Audit Log)"
                              className="p-1 rounded hover:bg-nv-canvas text-amber-400 cursor-pointer"
                            >
                              <Zap className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const entryPx = r.entry ?? live.liveCmp;
                                const slPx = r.sl ?? Number((entryPx * 0.975).toFixed(2));
                                const sizing = computePositionSize({
                                  entryPrice: entryPx,
                                  stopLossPrice: slPx,
                                });
                                addLiveTrackedTrade({
                                  ticker: r.ticker,
                                  side: r.orbSide,
                                  qty: sizing?.equityQty ?? 10,
                                  entryPrice: entryPx,
                                  stopLoss: slPx,
                                  target1: r.tp1,
                                  target2: r.tp2,
                                  target3: r.tp3,
                                  setupTag: `${BRAND.engines.orb.name} ${r.orbStars}/7 ORB`,
                                });
                                setTgStatus(`Tracked ${r.ticker} (${sizing?.equityQty ?? 10} sh) in Live Journal.`);
                              }}
                              title="1-Click Track Trade in Live Journal"
                              className="p-1 rounded hover:bg-nv-canvas text-emerald-400 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={() => onOpenChart(r.ticker)}
                                title="Open in Supercharts"
                                className="p-1 rounded hover:bg-nv-canvas text-nv-accent cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onInspectStock(r.ticker)}
                              title="Inspect Stock"
                              className="p-1 rounded hover:bg-nv-canvas text-nv-ink-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-nv-canvas/70">
                          <td colSpan={8} className="px-4 py-3">
                            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5">
                              {obj.stars.map((st) => (
                                <div
                                  key={st.key}
                                  className={`rounded border p-2 text-[10.5px] ${
                                    st.passed
                                      ? 'border-nv-positive/35 bg-nv-positive/10'
                                      : 'border-nv-border bg-nv-surface'
                                  }`}
                                >
                                  <div className="flex items-center justify-between font-semibold">
                                    <span className="truncate">{st.label}</span>
                                    {st.passed ? (
                                      <CheckCircle2 className="w-3 h-3 text-nv-positive shrink-0" />
                                    ) : (
                                      <XCircle className="w-3 h-3 text-nv-negative shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-[9.5px] text-nv-ink-muted mt-0.5 truncate">
                                    {st.detail}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
