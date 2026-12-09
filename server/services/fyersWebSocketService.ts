import { createRequire } from 'node:module';
import os from 'node:os';
import type { ServerBrokerConfig } from './fnoBrokerService.ts';
import { buildFyersAuthHeader, type FyersQuoteSample } from './fyersRateLimiter.ts';
import {
  normalizeBrokerTickSymbol,
  type LiveTickPayload,
} from '../../src/utils/liveTickBarUpdater.ts';

const require = createRequire(import.meta.url);

export interface FyersTickUpdate extends LiveTickPayload {
  brokerSymbol: string;
  timestamp: number;
}

export interface FyersWebSocketStatus {
  connected: boolean;
  connecting: boolean;
  hasConfig: boolean;
  subscribedCount: number;
  ticksReceived: number;
  lastTickAtMs: number | null;
  lastError: string | null;
}

interface FyersDataSocketInstance {
  LiteMode: string;
  FullMode: string;
  on: (event: string, cb: (payload: unknown) => void) => void;
  connect: () => void;
  subscribe: (symbols: string[], marketDepthFlag?: boolean) => Promise<void> | void;
  unsubscribe: (symbols: string[]) => Promise<void> | void;
  mode: (m: string) => void;
  autoreconnect?: (retryCount?: number) => void;
  isConnected: () => boolean;
  close: () => void;
}

type TickListener = (tick: FyersTickUpdate) => void;

const MAX_FYERS_WS_SYMBOLS = 95;

function loadFreshFyersDataSocketClass(resetSingleton: boolean): {
  getInstance: (
    token: string,
    logPath?: string,
    enableLogging?: boolean
  ) => FyersDataSocketInstance;
} {
  if (resetSingleton) {
    for (const cacheKey of Object.keys(require.cache)) {
      if (cacheKey.includes('fyers-api-v3') && cacheKey.includes('HSM')) {
        delete require.cache[cacheKey];
      }
    }
    const entryPath = require.resolve('fyers-api-v3');
    delete require.cache[entryPath];
  }
  const mod = require('fyers-api-v3') as {
    fyersDataSocket: {
      getInstance: (
        token: string,
        logPath?: string,
        enableLogging?: boolean
      ) => FyersDataSocketInstance;
    };
  };
  return mod.fyersDataSocket;
}

class FyersWebSocketManager {
  private socket: FyersDataSocketInstance | null = null;
  private isConnected = false;
  private isConnecting = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private activeConfig: ServerBrokerConfig | null = null;
  private activeAuthHeader: string | null = null;

  private targetSymbols: string[] = [];
  private socketSubscribedSet = new Set<string>();
  private latestTicks = new Map<string, FyersTickUpdate>();
  private listeners = new Set<TickListener>();

  private ticksReceived = 0;
  private lastTickAtMs: number | null = null;
  private lastError: string | null = null;
  private manualDisconnected = false;

  public getStatus(): FyersWebSocketStatus {
    return {
      connected: this.isConnected || Boolean(this.socket?.isConnected?.()),
      connecting: this.isConnecting,
      hasConfig: Boolean(this.activeAuthHeader),
      subscribedCount: this.targetSymbols.length,
      ticksReceived: this.ticksReceived,
      lastTickAtMs: this.lastTickAtMs,
      lastError: this.lastError,
    };
  }

  public getLatestTicks(): FyersTickUpdate[] {
    return Array.from(this.latestTicks.values());
  }

  public getActiveConfig(): ServerBrokerConfig | null {
    return this.activeConfig;
  }

  public setConfig(cfg: ServerBrokerConfig | null): void {
    if (!cfg || cfg.brokerId !== 'FYERS' || !cfg.accessToken) {
      this.disconnect();
      return;
    }

    const auth = buildFyersAuthHeader(cfg);
    if (!auth.header) {
      this.lastError = auth.error || 'Missing Fyers App ID or Access Token.';
      return;
    }

    const authChanged = this.activeAuthHeader !== null && this.activeAuthHeader !== auth.header;
    this.activeConfig = cfg;
    this.manualDisconnected = false;

    if (authChanged) {
      this.cleanupConnection(true);
    }

    this.activeAuthHeader = auth.header;

    if (!this.isConnected && !this.isConnecting) {
      this.connect(authChanged);
    }
  }

  public setTargetSymbols(symbols: string[]): void {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const raw of symbols) {
      const s = raw.trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      deduped.push(s);
      if (deduped.length >= MAX_FYERS_WS_SYMBOLS) break;
    }
    this.targetSymbols = deduped;

    if (this.socket && (this.isConnected || this.socket.isConnected?.())) {
      void this.reconcileSocketSubscriptions();
    }
  }

  public subscribe(symbols: string[]): void {
    const merged = [...symbols, ...this.targetSymbols];
    this.setTargetSymbols(merged);
  }

  public seedFromQuoteSample(quote: FyersQuoteSample): void {
    if (!quote.symbol || !Number.isFinite(quote.ltp) || quote.ltp <= 0) return;
    const canonical = normalizeBrokerTickSymbol(quote.symbol);
    if (!canonical) return;
    const existing = this.latestTicks.get(canonical);
    // Do not overwrite fresher WebSocket ticks with REST poll samples
    if (existing && existing.timestampMs >= Date.now() - 3000) return;

    const prevClose = quote.prevClose;
    const changeAbs =
      typeof prevClose === 'number' && prevClose > 0
        ? Number((quote.ltp - prevClose).toFixed(2))
        : 0;
    const changePct =
      typeof quote.chp === 'number'
        ? Number(quote.chp.toFixed(2))
        : typeof prevClose === 'number' && prevClose > 0
        ? Number((((quote.ltp - prevClose) / prevClose) * 100).toFixed(2))
        : 0;

    const tick: FyersTickUpdate = {
      symbol: canonical,
      brokerSymbol: quote.symbol,
      ltp: quote.ltp,
      changeAbs,
      changePct,
      prevClose,
      open: quote.open,
      high: quote.high,
      low: quote.low,
      volume: quote.volume ?? 0,
      timestampMs: quote.timestampSec ? quote.timestampSec * 1000 : Date.now(),
      timestamp: Date.now(),
    };
    this.emitTick(tick);
  }

  public addListener(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async reconcileSocketSubscriptions(): Promise<void> {
    const skt = this.socket;
    if (!skt) return;

    const targetSet = new Set(this.targetSymbols);
    const toUnsub: string[] = [];
    for (const active of this.socketSubscribedSet) {
      if (!targetSet.has(active)) {
        toUnsub.push(active);
      }
    }
    const toSub: string[] = [];
    for (const sym of this.targetSymbols) {
      if (!this.socketSubscribedSet.has(sym)) {
        toSub.push(sym);
      }
    }

    try {
      if (toUnsub.length > 0 && typeof skt.unsubscribe === 'function') {
        await skt.unsubscribe(toUnsub);
        for (const s of toUnsub) this.socketSubscribedSet.delete(s);
      }
      if (toSub.length > 0) {
        await skt.subscribe(toSub, false);
        for (const s of toSub) this.socketSubscribedSet.add(s);
      }
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : 'Failed updating Fyers WebSocket subscriptions';
    }
  }

  private emitTick(tick: FyersTickUpdate): void {
    this.latestTicks.set(tick.symbol, tick);
    for (const l of this.listeners) {
      try {
        l(tick);
      } catch {
        // isolate subscriber failures
      }
    }
  }

  private handleIncomingMessage(rawMsg: unknown): void {
    if (!rawMsg || typeof rawMsg !== 'object') return;
    const msg = rawMsg as Record<string, unknown>;

    // Confirmation / error control frames
    if (msg.s === 'error' || (typeof msg.code === 'number' && msg.code < 0)) {
      const errText =
        typeof msg.message === 'string'
          ? msg.message
          : `Fyers socket code ${String(msg.code ?? '')}`;
      this.lastError = errText;
      if (/limit|exceeded|symbols/i.test(errText) && this.targetSymbols.length > 25) {
        const trimmed = this.targetSymbols.slice(
          0,
          Math.min(80, Math.max(20, Math.floor(this.targetSymbols.length * 0.6)))
        );
        this.targetSymbols = trimmed;
        this.socketSubscribedSet.clear();
        if (this.socket && (this.isConnected || this.socket.isConnected?.())) {
          void this.reconcileSocketSubscriptions();
        }
      }
      return;
    }

    const rawSym =
      typeof msg.symbol === 'string'
        ? msg.symbol
        : typeof msg.n === 'string'
        ? msg.n
        : '';
    const ltp = Number(msg.ltp ?? 0);
    if (!rawSym || !Number.isFinite(ltp) || ltp <= 0) return;

    const canonical = normalizeBrokerTickSymbol(rawSym);
    if (!canonical) return;

    const prevClose = Number(msg.prev_close_price ?? 0);
    const rawCh = Number(msg.ch ?? NaN);
    const rawChp = Number(msg.chp ?? NaN);
    const changeAbs = Number.isFinite(rawCh)
      ? rawCh
      : prevClose > 0
      ? Number((ltp - prevClose).toFixed(2))
      : 0;
    const changePct = Number.isFinite(rawChp)
      ? rawChp
      : prevClose > 0
      ? Number((((ltp - prevClose) / prevClose) * 100).toFixed(2))
      : 0;

    const rawTs = Number(msg.exch_feed_time ?? msg.last_traded_time ?? 0);
    const timestampMs =
      rawTs > 1e12 ? rawTs : rawTs > 1e9 ? rawTs * 1000 : Date.now();

    const open = Number(msg.open_price ?? 0);
    const high = Number(msg.high_price ?? 0);
    const low = Number(msg.low_price ?? 0);
    const volume = Number(msg.vol_traded_today ?? msg.volume ?? 0);

    this.ticksReceived += 1;
    this.lastTickAtMs = Date.now();
    this.lastError = null;

    const tick: FyersTickUpdate = {
      symbol: canonical,
      brokerSymbol: rawSym,
      ltp,
      changeAbs,
      changePct,
      ...(prevClose > 0 ? { prevClose } : {}),
      ...(open > 0 ? { open } : {}),
      ...(high > 0 ? { high } : {}),
      ...(low > 0 ? { low } : {}),
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      timestampMs,
      timestamp: this.lastTickAtMs,
    };

    this.emitTick(tick);
  }

  public connect(forceFreshInstance = false): void {
    if (this.manualDisconnected || !this.activeAuthHeader) return;
    if (this.isConnected || this.isConnecting) return;

    this.isConnecting = true;
    this.lastError = null;

    try {
      const DataSocket = loadFreshFyersDataSocketClass(forceFreshInstance);
      const skt = DataSocket.getInstance(this.activeAuthHeader, os.tmpdir(), false);
      this.socket = skt;
      this.socketSubscribedSet.clear();

      skt.on('connect', () => {
        this.isConnected = true;
        this.isConnecting = false;
        this.lastError = null;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        try {
          if (typeof skt.mode === 'function' && skt.FullMode) {
            skt.mode(skt.FullMode);
          }
          if (typeof skt.autoreconnect === 'function') {
            skt.autoreconnect(10);
          }
        } catch {
          // ignore optional mode/reconnect setup errors
        }
        if (this.targetSymbols.length > 0) {
          void this.reconcileSocketSubscriptions();
        }
      });

      skt.on('message', (payload: unknown) => {
        if (Array.isArray(payload)) {
          for (const item of payload) {
            this.handleIncomingMessage(item);
          }
        } else {
          this.handleIncomingMessage(payload);
        }
      });

      skt.on('error', (err: unknown) => {
        const msg =
          typeof err === 'string'
            ? err
            : err && typeof err === 'object' && 'message' in err
            ? String((err as { message?: unknown }).message ?? 'Fyers socket error')
            : 'Fyers WebSocket connection error';
        this.lastError = msg;
        this.isConnected = false;
        this.isConnecting = false;
        this.scheduleReconnect();
      });

      skt.on('close', () => {
        this.isConnected = false;
        this.isConnecting = false;
        this.socketSubscribedSet.clear();
        if (!this.manualDisconnected) {
          this.scheduleReconnect();
        }
      });

      skt.connect();
    } catch (err) {
      this.isConnecting = false;
      this.isConnected = false;
      this.lastError =
        err instanceof Error
          ? err.message
          : 'Failed initializing Fyers v3 DataSocket (verify Access Token & App ID).';
      this.scheduleReconnect();
    }
  }

  private cleanupConnection(resetModuleCache = false): void {
    this.isConnected = false;
    this.isConnecting = false;
    this.socketSubscribedSet.clear();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    if (resetModuleCache) {
      for (const cacheKey of Object.keys(require.cache)) {
        if (cacheKey.includes('fyers-api-v3') && cacheKey.includes('HSM')) {
          delete require.cache[cacheKey];
        }
      }
      try {
        const entryPath = require.resolve('fyers-api-v3');
        delete require.cache[entryPath];
      } catch {
        // ignore
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.manualDisconnected || !this.activeAuthHeader) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(false);
    }, 10_000);
  }

  public disconnect(): void {
    this.manualDisconnected = true;
    this.activeConfig = null;
    this.activeAuthHeader = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupConnection(true);
  }
}

export const fyersWebSocketManager = new FyersWebSocketManager();
