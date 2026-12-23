import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ALL_STRATEGIES } from '../../server/engines/strategy';
import {
  evaluateTechnoFundaUniverse,
  type TechnoFundaPreset,
} from '../../server/engines/technoFundaGateEngine';
import { isNiftyFnoTicker } from '../data/nseUniverses';
import { computeSectorRankings } from '../utils/analytics';
import { auth } from '../lib/firebase';
import { authFetch } from '../lib/authFetch';
import {
  deleteStrategyDeployment,
  fetchUserStrategyDeployments,
  fetchUserStrategyTradeLedger,
  saveStrategyDeployment,
  updateStrategyDeployment,
  upsertStrategyTradesBatch,
} from '../lib/firestoreRepo';
import type { BrokerConfig } from '../components/Modals/BrokerIntegrationModal';
import type { StockRecord } from '../types/market';
import type {
  ForwardDeploymentConfig,
  FyersRateLimitSnapshot,
  PendingForwardSignal,
  SkippedForwardSignalNotice,
  StrategyConfig,
  StrategyTradeRecord,
  UniverseScopeMode,
} from '../types/strategy';

const DEPLOYMENTS_STORAGE_KEY = 'nv_strategy_deployments_v1';
const FORWARD_TRADES_STORAGE_KEY = 'nv_strategy_forward_trades_v1';
const PINNED_BACKTEST_STORAGE_KEY = 'nv_strategy_pinned_backtest_v1';
const CUSTOM_STRATEGIES_STORAGE_KEY = 'nv_custom_strategies_v1';
const PENDING_SIGNALS_STORAGE_KEY = 'nv_strategy_pending_signals_v1';

function loadLocalArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveLocalArray<T>(key: string, items: T[], limit = 600): void {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, limit)));
  } catch {
    // ignore storage quota errors
  }
}

function mergeDeployments(
  local: ForwardDeploymentConfig[],
  cloud: ForwardDeploymentConfig[]
): ForwardDeploymentConfig[] {
  const byId = new Map<string, ForwardDeploymentConfig>();
  for (const d of local) byId.set(d.deploymentId, d);
  for (const c of cloud) {
    const prev = byId.get(c.deploymentId);
    if (!prev || (Date.parse(c.updatedAtIso) || 0) >= (Date.parse(prev.updatedAtIso) || 0)) {
      byId.set(c.deploymentId, c);
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    b.updatedAtIso.localeCompare(a.updatedAtIso)
  );
}

function mergeTrades(
  existing: StrategyTradeRecord[],
  incoming: StrategyTradeRecord[]
): StrategyTradeRecord[] {
  const byId = new Map<string, StrategyTradeRecord>();
  for (const t of existing) byId.set(t.tradeId, t);
  for (const inc of incoming) {
    const prev = byId.get(inc.tradeId);
    if (!prev) {
      byId.set(inc.tradeId, inc);
    } else if (prev.status === 'CLOSED' && inc.status === 'OPEN') {
      // Never reopen an already closed trade
      continue;
    } else {
      byId.set(inc.tradeId, inc);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.entryTimestampMs - a.entryTimestampMs);
}

interface UseStrategyForwardEngineParams {
  stocks: StockRecord[];
  watchlistTickers: string[];
  userEmail: string | null;
  brokerConfig?: BrokerConfig | null;
  onNotify?: (msg: string) => void;
}

export function useStrategyForwardEngine({
  stocks,
  watchlistTickers,
  userEmail,
  brokerConfig = null,
  onNotify,
}: UseStrategyForwardEngineParams) {
  const [deployments, setDeployments] = useState<ForwardDeploymentConfig[]>(() =>
    loadLocalArray<ForwardDeploymentConfig>(DEPLOYMENTS_STORAGE_KEY)
  );
  const [forwardTrades, setForwardTrades] = useState<StrategyTradeRecord[]>(() =>
    loadLocalArray<StrategyTradeRecord>(FORWARD_TRADES_STORAGE_KEY)
  );
  const [pinnedBacktestTrades, setPinnedBacktestTrades] = useState<StrategyTradeRecord[]>(() =>
    loadLocalArray<StrategyTradeRecord>(PINNED_BACKTEST_STORAGE_KEY)
  );
  const [customStrategies, setCustomStrategies] = useState<StrategyConfig[]>(() =>
    loadLocalArray<StrategyConfig>(CUSTOM_STRATEGIES_STORAGE_KEY)
  );
  const [pendingSignals, setPendingSignals] = useState<PendingForwardSignal[]>(() =>
    loadLocalArray<PendingForwardSignal>(PENDING_SIGNALS_STORAGE_KEY)
  );
  const [skippedEntries, setSkippedEntries] = useState<SkippedForwardSignalNotice[]>([]);
  const [fyersBudget, setFyersBudget] = useState<FyersRateLimitSnapshot | null>(null);
  const [squaringOffTradeId, setSquaringOffTradeId] = useState<string | null>(null);
  const [isEvaluatingForward, setIsEvaluatingForward] = useState(false);
  const [lastEvaluatedAtIso, setLastEvaluatedAtIso] = useState<string | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);

  const evaluatingRef = useRef(false);
  const initialTickDoneRef = useRef(false);
  const pendingSignalsRef = useRef<PendingForwardSignal[]>(pendingSignals);
  const forwardTradesRef = useRef<StrategyTradeRecord[]>(forwardTrades);

  useEffect(() => {
    pendingSignalsRef.current = pendingSignals;
  }, [pendingSignals]);

  useEffect(() => {
    forwardTradesRef.current = forwardTrades;
  }, [forwardTrades]);

  const allStrategies = useMemo(() => {
    const map = new Map<string, StrategyConfig>(ALL_STRATEGIES.map((s) => [s.id, s]));
    for (const cs of customStrategies) {
      if (cs?.id) map.set(cs.id, cs);
    }
    return Array.from(map.values());
  }, [customStrategies]);

  const strategyMap = useMemo(
    () => new Map(allStrategies.map((s) => [s.id, s])),
    [allStrategies]
  );

  // Hydrate Fyers API budget counter cleanly on mount / broker change
  useEffect(() => {
    let active = true;
    fetch('/api/broker/fyers/budget')
      .then((res) => (res.ok ? res.json() : null))
      .then((snap: FyersRateLimitSnapshot | null) => {
        if (active && snap && typeof snap.usedLastMinute === 'number') {
          setFyersBudget(snap);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [brokerConfig?.brokerId, brokerConfig?.accessToken]);

  const saveCustomStrategy = useCallback(
    (strat: StrategyConfig) => {
      setCustomStrategies((prev) => {
        const filtered = prev.filter((s) => s.id !== strat.id);
        const next = [strat, ...filtered].slice(0, 40);
        saveLocalArray(CUSTOM_STRATEGIES_STORAGE_KEY, next, 40);
        return next;
      });
      onNotify?.(`Saved custom strategy "${strat.shortName}".`);
    },
    [onNotify]
  );

  const deleteCustomStrategy = useCallback(
    (strategyId: string) => {
      setCustomStrategies((prev) => {
        const next = prev.filter((s) => s.id !== strategyId);
        saveLocalArray(CUSTOM_STRATEGIES_STORAGE_KEY, next, 40);
        return next;
      });
      onNotify?.('Deleted custom strategy.');
    },
    [onNotify]
  );

  // Sync from Firestore when verified user signs in
  useEffect(() => {
    if (!userEmail) return;
    let active = true;
    Promise.all([
      fetchUserStrategyDeployments().catch(() => []),
      fetchUserStrategyTradeLedger().catch(() => []),
    ]).then(([cloudDeps, cloudTrades]) => {
      if (!active) return;
      if (cloudDeps.length > 0) {
        setDeployments((prev) => {
          const merged = mergeDeployments(prev, cloudDeps);
          saveLocalArray(DEPLOYMENTS_STORAGE_KEY, merged, 100);
          return merged;
        });
      }
      if (cloudTrades.length > 0) {
        const fwd = cloudTrades.filter((t) => t.mode === 'FORWARD');
        const bt = cloudTrades.filter((t) => t.mode === 'BACKTEST');
        if (fwd.length > 0) {
          setForwardTrades((prev) => {
            const merged = mergeTrades(prev, fwd);
            saveLocalArray(FORWARD_TRADES_STORAGE_KEY, merged, 600);
            return merged;
          });
        }
        if (bt.length > 0) {
          setPinnedBacktestTrades((prev) => {
            const merged = mergeTrades(prev, bt);
            saveLocalArray(PINNED_BACKTEST_STORAGE_KEY, merged, 600);
            return merged;
          });
        }
      }
    });
    return () => {
      active = false;
    };
  }, [userEmail]);

  const resolveTickersForDeployments = useCallback(
    (targetDeps: ForwardDeploymentConfig[]): string[] => {
      const allNifty500 = stocks.map((s) => s.ticker.toUpperCase());
      const set = new Set<string>();
      let cachedSectorRrg: Map<string, ReturnType<typeof computeSectorRankings>[number]['quadrant']> | null = null;
      for (const dep of targetDeps) {
        if (dep.universeMode === 'NIFTY_500') {
          for (const t of allNifty500) set.add(t);
        } else if (dep.universeMode === 'FNO_ELIGIBLE') {
          for (const t of allNifty500) {
            if (isNiftyFnoTicker(t)) set.add(t);
          }
        } else if (dep.universeMode === 'ACTIVE_WATCHLIST') {
          for (const t of watchlistTickers) set.add(t.toUpperCase());
        } else if (dep.universeMode === 'TECHNO_FUNDA_QUALIFIED') {
          if (!cachedSectorRrg) {
            cachedSectorRrg = new Map(
              computeSectorRankings(stocks).map((r) => [r.sector, r.quadrant])
            );
          }
          const preset: TechnoFundaPreset = dep.technoFundaPreset ?? 'BALANCED_QUALITY';
          const { passedTickers } = evaluateTechnoFundaUniverse({
            stocks,
            preset,
            sectorRrgMap: cachedSectorRrg,
          });
          for (const t of passedTickers) set.add(t);
        } else if (dep.universeMode === 'CUSTOM' && dep.customTickers) {
          for (const t of dep.customTickers) set.add(t.toUpperCase());
        }
      }
      return Array.from(set).slice(0, 520);
    },
    [stocks, watchlistTickers]
  );

  const evaluateForwardBatch = useCallback(
    async (
      targetDeployments: ForwardDeploymentConfig[],
      currentForwardTrades: StrategyTradeRecord[]
    ) => {
      if (evaluatingRef.current || stocks.length === 0) return null;
      const activeDeps = targetDeployments.filter((d) => d.status === 'ACTIVE');
      const openTrades = currentForwardTrades.filter((t) => t.status === 'OPEN');
      if (
        activeDeps.length === 0 &&
        openTrades.length === 0 &&
        pendingSignalsRef.current.length === 0
      ) {
        return null;
      }

      evaluatingRef.current = true;
      setIsEvaluatingForward(true);
      setForwardError(null);

      try {
        const universeTickers = resolveTickersForDeployments(activeDeps);
        const res = await authFetch('/api/strategy/forward/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deployments: activeDeps,
            openTrades,
            universeTickers,
            dailyAccountPnlPct: 0,
            customStrategies,
            brokerConfig: brokerConfig ?? undefined,
            pendingSignals: pendingSignalsRef.current,
          }),
        });
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload?.error || 'Forward evaluation failed.');
        }

        const updatedOpen: StrategyTradeRecord[] = Array.isArray(payload.updatedOpenTrades)
          ? payload.updatedOpenTrades
          : [];
        const newlyOpened: StrategyTradeRecord[] = Array.isArray(payload.newlyOpenedTrades)
          ? payload.newlyOpenedTrades
          : [];
        const queued: PendingForwardSignal[] = Array.isArray(payload.queuedPendingSignals)
          ? payload.queuedPendingSignals
          : [];
        const skipped: SkippedForwardSignalNotice[] = Array.isArray(payload.skippedEntries)
          ? payload.skippedEntries
          : [];
        const evalIso: string =
          typeof payload.evaluatedAtIso === 'string'
            ? payload.evaluatedAtIso
            : new Date().toISOString();

        if (payload.fyersBudget && typeof payload.fyersBudget.usedLastMinute === 'number') {
          setFyersBudget(payload.fyersBudget as FyersRateLimitSnapshot);
        }

        setPendingSignals(queued);
        pendingSignalsRef.current = queued;
        saveLocalArray(PENDING_SIGNALS_STORAGE_KEY, queued, 120);
        setSkippedEntries(skipped);

        const changedTrades = [...updatedOpen, ...newlyOpened];
        if (changedTrades.length > 0) {
          setForwardTrades((prev) => {
            const merged = mergeTrades(prev, changedTrades);
            saveLocalArray(FORWARD_TRADES_STORAGE_KEY, merged, 600);
            return merged;
          });
        }

        setDeployments((prev) => {
          const activeIds = new Set(activeDeps.map((d) => d.deploymentId));
          const next = prev.map((d) =>
            activeIds.has(d.deploymentId)
              ? { ...d, lastEvaluatedAtIso: evalIso, updatedAtIso: evalIso }
              : d
          );
          saveLocalArray(DEPLOYMENTS_STORAGE_KEY, next, 100);
          return next;
        });

        setLastEvaluatedAtIso(evalIso);

        // Persist changed trades & evaluation stamps to Firestore if signed in
        if (auth.currentUser?.emailVerified) {
          if (changedTrades.length > 0) {
            void upsertStrategyTradesBatch(changedTrades).catch(() => {});
          }
          for (const d of activeDeps) {
            void updateStrategyDeployment(d.deploymentId, {
              lastEvaluatedAtIso: evalIso,
            }).catch(() => {});
          }
        }

        return {
          openedCount: newlyOpened.length,
          updatedCount: updatedOpen.length,
          queuedCount: queued.length,
          evaluatedAtIso: evalIso,
        };
      } catch (err) {
        setForwardError(
          err instanceof Error ? err.message : 'Unable to evaluate live forward tick.'
        );
        return null;
      } finally {
        evaluatingRef.current = false;
        setIsEvaluatingForward(false);
      }
    },
    [brokerConfig, customStrategies, resolveTickersForDeployments, stocks.length]
  );

  const runForwardTickNow = useCallback(async () => {
    return evaluateForwardBatch(deployments, forwardTrades);
  }, [deployments, evaluateForwardBatch, forwardTrades]);

  const squareOffTrade = useCallback(
    async (tradeId: string): Promise<boolean> => {
      const target = forwardTradesRef.current.find(
        (t) => t.tradeId === tradeId && t.status === 'OPEN'
      );
      if (!target) return false;

      setSquaringOffTradeId(tradeId);
      setForwardError(null);
      try {
        const res = await authFetch('/api/strategy/forward/square-off', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            trade: target,
            brokerConfig: brokerConfig ?? undefined,
            customStrategies,
          }),
        });
        const payload = await res.json();
        if (payload?.fyersBudget && typeof payload.fyersBudget.usedLastMinute === 'number') {
          setFyersBudget(payload.fyersBudget as FyersRateLimitSnapshot);
        }
        if (!res.ok || !payload?.trade) {
          const msg = payload?.error || 'Square-off blocked because live broker quotes are unavailable.';
          setForwardError(msg);
          onNotify?.(msg);
          return false;
        }

        const closedTrade = payload.trade as StrategyTradeRecord;
        setForwardTrades((prev) => {
          const merged = mergeTrades(prev, [closedTrade]);
          saveLocalArray(FORWARD_TRADES_STORAGE_KEY, merged, 600);
          return merged;
        });

        if (auth.currentUser?.emailVerified) {
          void upsertStrategyTradesBatch([closedTrade]).catch(() => {});
        }

        const sign = closedTrade.netPnlInr >= 0 ? '+' : '-';
        onNotify?.(
          `Squared off ${closedTrade.symbol} at live leg premiums · Net P&L ${sign}₹${Math.abs(
            Math.round(closedTrade.netPnlInr)
          ).toLocaleString('en-IN')}.`
        );
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to execute manual square-off.';
        setForwardError(msg);
        onNotify?.(msg);
        return false;
      } finally {
        setSquaringOffTradeId(null);
      }
    },
    [brokerConfig, customStrategies, onNotify]
  );

  // Initial auto-tick when market stocks load + 60-second background poll for ACTIVE deployments
  useEffect(() => {
    if (stocks.length === 0) return;
    const hasWork =
      deployments.some((d) => d.status === 'ACTIVE') ||
      forwardTrades.some((t) => t.status === 'OPEN') ||
      pendingSignals.length > 0;
    if (!hasWork) return;

    if (!initialTickDoneRef.current) {
      initialTickDoneRef.current = true;
      const t = window.setTimeout(() => {
        void evaluateForwardBatch(deployments, forwardTrades);
      }, 1200);
      return () => window.clearTimeout(t);
    }
  }, [stocks.length, deployments, forwardTrades, pendingSignals.length, evaluateForwardBatch]);

  useEffect(() => {
    if (stocks.length === 0) return;
    const hasActive =
      deployments.some((d) => d.status === 'ACTIVE') ||
      forwardTrades.some((t) => t.status === 'OPEN');
    if (!hasActive) return;

    const isNseOpenNow = () => {
      const ist = new Date(Date.now() + 5.5 * 3600_000);
      const day = ist.getUTCDay();
      if (day === 0 || day === 6) return false;
      const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      return mins >= 9 * 60 + 10 && mins <= 15 * 60 + 40;
    };

    const timer = window.setInterval(() => {
      if (!isNseOpenNow()) return;
      void evaluateForwardBatch(deployments, forwardTrades);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [stocks.length, deployments, forwardTrades, evaluateForwardBatch]);

  // Fast 20s Pending Entry Queue auto-drain so queued F&O triggers never miss trades across Fyers windows
  useEffect(() => {
    if (stocks.length === 0 || pendingSignals.length === 0) return;
    const hasActiveDeps = deployments.some((d) => d.status === 'ACTIVE');
    if (!hasActiveDeps) return;

    const delayMs = fyersBudget?.isCooldownActive
      ? Math.max(20_000, (fyersBudget.cooldownRemainingSec || 65) * 1000 + 1000)
      : 20_000;

    const drainTimer = window.setTimeout(() => {
      const ist = new Date(Date.now() + 5.5 * 3600_000);
      const day = ist.getUTCDay();
      const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      if (day === 0 || day === 6 || mins < 9 * 60 + 10 || mins > 15 * 60 + 40) return;
      void evaluateForwardBatch(deployments, forwardTradesRef.current);
    }, delayMs);

    return () => window.clearTimeout(drainTimer);
  }, [
    stocks.length,
    pendingSignals.length,
    deployments,
    fyersBudget?.isCooldownActive,
    fyersBudget?.cooldownRemainingSec,
    evaluateForwardBatch,
  ]);

  const deployStrategy = useCallback(
    async (opts: {
      strategyId: string;
      universeMode: UniverseScopeMode;
      customTickers?: string[];
      watchlistName?: string;
      capitalPerTradeInr?: number;
      maxConcurrentPositions?: number;
      maxDailyLossPct?: number;
    }): Promise<ForwardDeploymentConfig | null> => {
      const strat = strategyMap.get(opts.strategyId);
      if (!strat) return null;

      const nowIso = new Date().toISOString();
      const uid = auth.currentUser?.uid || 'local_desk';
      const customClean = (opts.customTickers ?? [])
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 120);

      // Reuse paused deployment if same strategy + universe exists, else create a new one
      const existing = deployments.find(
        (d) =>
          d.strategyId === strat.id &&
          d.universeMode === opts.universeMode &&
          d.status !== 'STOPPED'
      );

      const dep: ForwardDeploymentConfig = existing
        ? {
            ...existing,
            status: 'ACTIVE',
            customTickers: customClean.length > 0 ? customClean : existing.customTickers,
            capitalPerTradeInr: opts.capitalPerTradeInr ?? existing.capitalPerTradeInr,
            maxConcurrentPositions: opts.maxConcurrentPositions ?? existing.maxConcurrentPositions,
            maxDailyLossPct: opts.maxDailyLossPct ?? existing.maxDailyLossPct,
            updatedAtIso: nowIso,
          }
        : {
            deploymentId: `dep_${strat.id.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString(36)}`,
            ownerId: uid,
            strategyId: strat.id,
            strategyName: strat.name,
            shortName: strat.shortName,
            segment: strat.segment,
            regime: strat.regime,
            status: 'ACTIVE',
            universeMode: opts.universeMode,
            watchlistName: opts.watchlistName,
            customTickers: customClean.length > 0 ? customClean : undefined,
            capitalPerTradeInr: opts.capitalPerTradeInr ?? 100_000,
            maxConcurrentPositions: opts.maxConcurrentPositions ?? 10,
            maxDailyLossPct: opts.maxDailyLossPct ?? strat.riskRules.maxDailyLossPct ?? 3,
            deployedAtIso: nowIso,
            lastEvaluatedAtIso: nowIso,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          };

      const nextDeps = mergeDeployments(deployments, [dep]);
      setDeployments(nextDeps);
      saveLocalArray(DEPLOYMENTS_STORAGE_KEY, nextDeps, 100);

      if (auth.currentUser?.emailVerified) {
        await saveStrategyDeployment(dep).catch(() => {});
      }

      onNotify?.(
        `Deployed ${strat.shortName} for live forward testing (${opts.universeMode.replace(/_/g, ' ')}).`
      );

      // Immediately evaluate first live tick
      void evaluateForwardBatch([dep], forwardTrades);
      return dep;
    },
    [deployments, evaluateForwardBatch, forwardTrades, onNotify, strategyMap]
  );

  const toggleDeploymentStatus = useCallback(async (deploymentId: string) => {
    const nowIso = new Date().toISOString();
    let nextStatus: 'ACTIVE' | 'PAUSED' = 'PAUSED';
    setDeployments((prev) => {
      const next = prev.map((d) => {
        if (d.deploymentId !== deploymentId || d.status === 'STOPPED') return d;
        nextStatus = d.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
        return { ...d, status: nextStatus, updatedAtIso: nowIso };
      });
      saveLocalArray(DEPLOYMENTS_STORAGE_KEY, next, 100);
      return next;
    });
    if (auth.currentUser?.emailVerified) {
      void updateStrategyDeployment(deploymentId, { status: nextStatus }).catch(() => {});
    }
  }, []);

  const stopDeployment = useCallback(async (deploymentId: string) => {
    const nowIso = new Date().toISOString();
    setDeployments((prev) => {
      const next = prev.map((d) =>
        d.deploymentId === deploymentId
          ? { ...d, status: 'STOPPED' as const, updatedAtIso: nowIso }
          : d
      );
      saveLocalArray(DEPLOYMENTS_STORAGE_KEY, next, 100);
      return next;
    });
    if (auth.currentUser?.emailVerified) {
      void updateStrategyDeployment(deploymentId, { status: 'STOPPED' }).catch(() => {});
    }
  }, []);

  const removeDeployment = useCallback(async (deploymentId: string) => {
    setDeployments((prev) => {
      const next = prev.filter((d) => d.deploymentId !== deploymentId);
      saveLocalArray(DEPLOYMENTS_STORAGE_KEY, next, 100);
      return next;
    });
    if (auth.currentUser?.emailVerified) {
      void deleteStrategyDeployment(deploymentId).catch(() => {});
    }
  }, []);

  const pinBacktestTradesToLedger = useCallback(
    async (trades: StrategyTradeRecord[]): Promise<{ savedCount: number }> => {
      if (trades.length === 0) return { savedCount: 0 };
      const uid = auth.currentUser?.uid || 'local_desk';
      const runId = `bt_${Date.now().toString(36)}`;
      const normalized = trades.slice(0, 120).map((t) => ({
        ...t,
        ownerId: uid,
        backtestRunId: runId,
        mode: 'BACKTEST' as const,
      }));

      setPinnedBacktestTrades((prev) => {
        const merged = mergeTrades(prev, normalized);
        saveLocalArray(PINNED_BACKTEST_STORAGE_KEY, merged, 600);
        return merged;
      });

      if (auth.currentUser?.emailVerified) {
        const res = await upsertStrategyTradesBatch(normalized).catch(() => ({
          savedCount: 0,
        }));
        onNotify?.(`Saved ${res.savedCount} backtest hits to Firestore trade ledger.`);
        return { savedCount: res.savedCount };
      }

      onNotify?.(
        `Saved ${normalized.length} backtest hits locally (sign in with Google to sync to Firestore).`
      );
      return { savedCount: normalized.length };
    },
    [onNotify]
  );

  return {
    deployments,
    forwardTrades,
    pinnedBacktestTrades,
    customStrategies,
    allStrategies,
    pendingSignals,
    skippedEntries,
    fyersBudget,
    squaringOffTradeId,
    isEvaluatingForward,
    lastEvaluatedAtIso,
    forwardError,
    saveCustomStrategy,
    deleteCustomStrategy,
    deployStrategy,
    toggleDeploymentStatus,
    stopDeployment,
    removeDeployment,
    runForwardTickNow,
    squareOffTrade,
    pinBacktestTradesToLedger,
  };
}
