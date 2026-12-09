import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  normalizeBrokerTickSymbol,
  type LiveTickPayload,
} from '../utils/liveTickBarUpdater';

type SymbolListener = (tick: LiveTickPayload) => void;
type StoreListener = () => void;

export type LiveStreamStatus = 'idle' | 'connecting' | 'open' | 'error';

export interface LiveTickStoreSnapshot {
  version: number;
  status: LiveStreamStatus;
  lastTickAtMs: number | null;
  ticksBySymbol: ReadonlyMap<string, LiveTickPayload>;
}

class LiveTickStore {
  private eventSource: EventSource | null = null;
  private status: LiveStreamStatus = 'idle';
  private lastTickAtMs: number | null = null;
  private version = 0;

  private ticksBySymbol = new Map<string, LiveTickPayload>();
  private symbolListeners = new Map<string, Set<SymbolListener>>();
  private batchedListeners = new Set<StoreListener>();
  private batchTimer: number | null = null;

  private snapshot: LiveTickStoreSnapshot = {
    version: 0,
    status: 'idle',
    lastTickAtMs: null,
    ticksBySymbol: this.ticksBySymbol,
  };

  private lastSyncedSymbolsSig = '';
  private symbolSyncTimer: number | null = null;

  public start(): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    if (this.eventSource) return;

    this.status = 'connecting';
    this.scheduleBatchedNotify();

    const es = new EventSource('/api/live-ticks-stream');
    this.eventSource = es;

    es.onopen = () => {
      this.status = 'open';
      this.scheduleBatchedNotify();
    };

    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as
          | { type?: string; ticks?: LiveTickPayload[] }
          | LiveTickPayload;
        if (
          parsed &&
          typeof parsed === 'object' &&
          'type' in parsed &&
          parsed.type === 'snapshot' &&
          Array.isArray(parsed.ticks)
        ) {
          for (const t of parsed.ticks) {
            this.ingestTick(t);
          }
          return;
        }
        this.ingestTick(parsed as LiveTickPayload);
      } catch {
        // ignore malformed SSE packet
      }
    };

    es.onerror = () => {
      // Browser EventSource automatically reconnects; mark transient state cleanly
      if (this.status === 'open') {
        this.status = 'connecting';
        this.scheduleBatchedNotify();
      }
    };
  }

  public stop(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.status = 'idle';
    if (this.batchTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    this.commitSnapshot();
  }

  public ingestTick(raw: LiveTickPayload): void {
    if (!raw || !raw.symbol || !Number.isFinite(raw.ltp) || raw.ltp <= 0) return;
    const canonical = normalizeBrokerTickSymbol(raw.symbol);
    if (!canonical) return;

    const tick: LiveTickPayload = {
      ...raw,
      symbol: canonical,
      timestampMs:
        typeof raw.timestampMs === 'number' && raw.timestampMs > 0
          ? raw.timestampMs
          : Date.now(),
    };

    this.ticksBySymbol.set(canonical, tick);
    this.lastTickAtMs = Date.now();
    this.status = 'open';

    // 1. Dispatch immediately to active chart pane listeners for this symbol (zero lag, zero React tree re-render)
    const direct = this.symbolListeners.get(canonical);
    if (direct && direct.size > 0) {
      for (const cb of direct) {
        try {
          cb(tick);
        } catch {
          // ignore listener error
        }
      }
    }

    // 2. Coalesce React UI snapshot notifications (watchlists, tape headers) at ~150ms
    this.scheduleBatchedNotify();
  }

  private scheduleBatchedNotify(): void {
    if (typeof window === 'undefined') return;
    if (this.batchTimer !== null) return;
    this.batchTimer = window.setTimeout(() => {
      this.batchTimer = null;
      this.commitSnapshot();
    }, 140);
  }

  private commitSnapshot(): void {
    this.version += 1;
    this.snapshot = {
      version: this.version,
      status: this.status,
      lastTickAtMs: this.lastTickAtMs,
      ticksBySymbol: new Map(this.ticksBySymbol),
    };
    for (const l of this.batchedListeners) {
      l();
    }
  }

  public getTick(symbol: string): LiveTickPayload | undefined {
    const canonical = normalizeBrokerTickSymbol(symbol);
    return canonical ? this.ticksBySymbol.get(canonical) : undefined;
  }

  public hasRecentTicks(withinMs = 30_000): boolean {
    if (!this.lastTickAtMs) return false;
    return Date.now() - this.lastTickAtMs <= withinMs;
  }

  public subscribeSymbolTick(symbol: string, cb: SymbolListener): () => void {
    const canonical = normalizeBrokerTickSymbol(symbol);
    if (!canonical) return () => {};
    let set = this.symbolListeners.get(canonical);
    if (!set) {
      set = new Set();
      this.symbolListeners.set(canonical, set);
    }
    set.add(cb);

    return () => {
      const current = this.symbolListeners.get(canonical);
      if (!current) return;
      current.delete(cb);
      if (current.size === 0) {
        this.symbolListeners.delete(canonical);
      }
    };
  }

  public subscribeBatched = (listener: StoreListener): (() => void) => {
    this.batchedListeners.add(listener);
    return () => {
      this.batchedListeners.delete(listener);
    };
  };

  public getSnapshot = (): LiveTickStoreSnapshot => {
    return this.snapshot;
  };

  public syncWsSymbolUniverse(
    prioritySymbols: ReadonlyArray<string>,
    watchlistSymbols: ReadonlyArray<string>
  ): void {
    if (typeof window === 'undefined') return;
    const normPriority = Array.from(
      new Set(prioritySymbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
    );
    const normWatchlist = Array.from(
      new Set(watchlistSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
    );
    const sig = `${normPriority.join(',')}||${normWatchlist.slice(0, 80).join(',')}`;
    if (sig === this.lastSyncedSymbolsSig) return;
    this.lastSyncedSymbolsSig = sig;

    if (this.symbolSyncTimer !== null) {
      window.clearTimeout(this.symbolSyncTimer);
    }
    this.symbolSyncTimer = window.setTimeout(() => {
      this.symbolSyncTimer = null;
      void fetch('/api/broker/fyers/websocket-symbols', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prioritySymbols: normPriority,
          watchlistSymbols: normWatchlist.slice(0, 80),
        }),
      }).catch(() => {});
    }, 250);
  }
}

export const liveTickStore = new LiveTickStore();

export function useLiveTicksSnapshot(): LiveTickStoreSnapshot {
  return useSyncExternalStore(
    liveTickStore.subscribeBatched,
    liveTickStore.getSnapshot,
    liveTickStore.getSnapshot
  );
}

export function useLiveSymbolTick(symbol: string): LiveTickPayload | undefined {
  const canonical = normalizeBrokerTickSymbol(symbol);
  const [tick, setTick] = useState<LiveTickPayload | undefined>(() =>
    canonical ? liveTickStore.getTick(canonical) : undefined
  );

  useEffect(() => {
    setTick(canonical ? liveTickStore.getTick(canonical) : undefined);
    if (!canonical) return;
    return liveTickStore.subscribeSymbolTick(canonical, (nextTick) => {
      setTick(nextTick);
    });
  }, [canonical]);

  return tick;
}
