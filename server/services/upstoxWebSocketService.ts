import WebSocket from 'ws';
import { getUpstoxEqKeyMap, UPSTOX_SPOT_INDEX_KEYS } from './fnoInstrumentResolver.ts';
import type { FyersTickUpdate } from './fyersWebSocketService.ts';

type TickListener = (tick: FyersTickUpdate) => void;

export interface UpstoxWsStatus {
  brokerId: 'UPSTOX';
  connected: boolean;
  connecting: boolean;
  subscribedCount: number;
  ticksReceived: number;
  lastTickAtMs: number | null;
  lastError: string | null;
}

// =============================================================================
// Minimal Zero-Dependency Protobuf Wire Decoder for Upstox MarketDataFeedV3
// =============================================================================
function readVarint(buf: Buffer, offset: number): { val: number; next: number } {
  let val = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
    if (shift > 49) break;
  }
  return { val, next: pos };
}

function skipField(buf: Buffer, wireType: number, pos: number): number {
  if (wireType === 0) return readVarint(buf, pos).next;
  if (wireType === 1) return Math.min(buf.length, pos + 8);
  if (wireType === 2) {
    const { val: len, next } = readVarint(buf, pos);
    return Math.min(buf.length, next + len);
  }
  if (wireType === 5) return Math.min(buf.length, pos + 4);
  return buf.length;
}

function decodeLtpcMessage(buf: Buffer, start: number, end: number): {
  ltp?: number;
  ltt?: number;
  cp?: number;
} {
  let pos = start;
  let ltp: number | undefined;
  let ltt: number | undefined;
  let cp: number | undefined;

  while (pos < end) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const fieldNo = tag.val >>> 3;
    const wireType = tag.val & 7;

    if (fieldNo === 1 && wireType === 1 && pos + 8 <= end) {
      ltp = buf.readDoubleLE(pos);
      pos += 8;
    } else if (fieldNo === 2 && wireType === 0) {
      const v = readVarint(buf, pos);
      ltt = v.val;
      pos = v.next;
    } else if (fieldNo === 4 && wireType === 1 && pos + 8 <= end) {
      cp = buf.readDoubleLE(pos);
      pos += 8;
    } else {
      pos = skipField(buf, wireType, pos);
    }
  }
  return { ltp, ltt, cp };
}

function decodeFeedMessage(buf: Buffer, start: number, end: number): {
  ltp?: number;
  ltt?: number;
  cp?: number;
} {
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const fieldNo = tag.val >>> 3;
    const wireType = tag.val & 7;

    // Field 1: LTPC directly (in ltpc mode)
    if (fieldNo === 1 && wireType === 2) {
      const { val: len, next } = readVarint(buf, pos);
      const subEnd = Math.min(end, next + len);
      const ltpc = decodeLtpcMessage(buf, next, subEnd);
      if (ltpc.ltp && ltpc.ltp > 0) return ltpc;
      pos = subEnd;
    } else if (fieldNo === 2 && wireType === 2) {
      // Field 2: FullFeed (marketFF=1 or indexFF=2 -> ltpc=1)
      const { val: len, next } = readVarint(buf, pos);
      const ffEnd = Math.min(end, next + len);
      let ffPos = next;
      while (ffPos < ffEnd) {
        const ffTag = readVarint(buf, ffPos);
        ffPos = ffTag.next;
        const ffField = ffTag.val >>> 3;
        const ffWire = ffTag.val & 7;
        if ((ffField === 1 || ffField === 2) && ffWire === 2) {
          const inner = readVarint(buf, ffPos);
          const innerEnd = Math.min(ffEnd, inner.next + inner.val);
          let iPos = inner.next;
          while (iPos < innerEnd) {
            const iTag = readVarint(buf, iPos);
            iPos = iTag.next;
            if ((iTag.val >>> 3) === 1 && (iTag.val & 7) === 2) {
              const l = readVarint(buf, iPos);
              const ltpc = decodeLtpcMessage(buf, l.next, Math.min(innerEnd, l.next + l.val));
              if (ltpc.ltp && ltpc.ltp > 0) return ltpc;
              iPos = Math.min(innerEnd, l.next + l.val);
            } else {
              iPos = skipField(buf, iTag.val & 7, iPos);
            }
          }
          ffPos = innerEnd;
        } else {
          ffPos = skipField(buf, ffWire, ffPos);
        }
      }
      pos = ffEnd;
    } else {
      pos = skipField(buf, wireType, pos);
    }
  }
  return {};
}

function decodeFeedResponseMap(buf: Buffer): Array<{ key: string; ltp: number; ltt?: number; cp?: number }> {
  const out: Array<{ key: string; ltp: number; ltt?: number; cp?: number }> = [];
  let pos = 0;

  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const fieldNo = tag.val >>> 3;
    const wireType = tag.val & 7;

    if (fieldNo === 3 && wireType === 2) {
      const { val: entryLen, next } = readVarint(buf, pos);
      const entryEnd = Math.min(buf.length, next + entryLen);
      let ePos = next;
      let key = '';
      let parsed: { ltp?: number; ltt?: number; cp?: number } = {};

      while (ePos < entryEnd) {
        const eTag = readVarint(buf, ePos);
        ePos = eTag.next;
        const eField = eTag.val >>> 3;
        const eWire = eTag.val & 7;
        if (eField === 1 && eWire === 2) {
          const s = readVarint(buf, ePos);
          const sEnd = Math.min(entryEnd, s.next + s.val);
          key = buf.toString('utf8', s.next, sEnd);
          ePos = sEnd;
        } else if (eField === 2 && eWire === 2) {
          const v = readVarint(buf, ePos);
          const vEnd = Math.min(entryEnd, v.next + v.val);
          parsed = decodeFeedMessage(buf, v.next, vEnd);
          ePos = vEnd;
        } else {
          ePos = skipField(buf, eWire, ePos);
        }
      }

      if (key && parsed.ltp && Number.isFinite(parsed.ltp) && parsed.ltp > 0) {
        out.push({ key, ltp: parsed.ltp, ltt: parsed.ltt, cp: parsed.cp });
      }
      pos = entryEnd;
    } else {
      pos = skipField(buf, wireType, pos);
    }
  }
  return out;
}

// =============================================================================
// Upstox Live Market Data WebSocket Manager (Supports 500+ NSE Symbols)
// =============================================================================
class UpstoxWebSocketManager {
  private ws: WebSocket | null = null;
  private accessToken = '';
  private targetTickers: string[] = [];
  private extraInstrumentKeys = new Map<string, string>(); // instrumentKey -> label (Phase 2 F&O option legs)
  private keyToTicker = new Map<string, string>();
  private latestTicks = new Map<string, FyersTickUpdate>();
  private listeners = new Set<TickListener>();

  private connected = false;
  private connecting = false;
  private manualDisconnected = false;
  private ticksReceived = 0;
  private subscribedCount = 0;
  private lastTickAtMs: number | null = null;
  private lastError: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;

  public setTargetTickers(tickers: string[]): void {
    this.targetTickers = Array.from(
      new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))
    );
  }

  /**
   * Updates extra instrument keys (e.g. active NSE_FO option legs for Phase 2 recording).
   * When the socket is already OPEN, sends live diff-based sub/unsub frames immediately
   * without tearing down equity/index subscriptions.
   */
  public setExtraInstrumentKeys(
    entries: Array<{ key: string; label: string }>
  ): { total: number; added: number; removed: number; pushedLive: boolean } {
    const next = new Map<string, string>();
    for (const e of entries) {
      const k = String(e.key ?? '').trim();
      const l = String(e.label ?? '').trim().toUpperCase();
      if (k && l) next.set(k, l);
    }

    const removedKeys: string[] = [];
    for (const [oldKey, oldLabel] of this.extraInstrumentKeys.entries()) {
      if (!next.has(oldKey)) {
        removedKeys.push(oldKey);
        if (this.keyToTicker.get(oldKey) === oldLabel) {
          this.keyToTicker.delete(oldKey);
        }
      }
    }

    const addedKeys: string[] = [];
    for (const [newKey, newLabel] of next.entries()) {
      const prevLabel = this.extraInstrumentKeys.get(newKey);
      if (prevLabel === undefined) {
        if (!this.keyToTicker.has(newKey)) {
          this.keyToTicker.set(newKey, newLabel);
          addedKeys.push(newKey);
        }
      } else if (this.keyToTicker.get(newKey) === prevLabel && prevLabel !== newLabel) {
        this.keyToTicker.set(newKey, newLabel);
      }
    }

    this.extraInstrumentKeys = next;
    let pushedLive = false;
    if (this.ws && this.connected && this.ws.readyState === WebSocket.OPEN) {
      try {
        for (let i = 0; i < removedKeys.length; i += 100) {
          const chunk = removedKeys.slice(i, i + 100);
          this.ws.send(
            Buffer.from(
              JSON.stringify({
                guid: `indus_desk_opt_unsub_${Date.now()}_${i}`,
                method: 'unsub',
                data: { instrumentKeys: chunk },
              })
            )
          );
        }
        for (let i = 0; i < addedKeys.length; i += 100) {
          const chunk = addedKeys.slice(i, i + 100);
          this.ws.send(
            Buffer.from(
              JSON.stringify({
                guid: `indus_desk_opt_sub_${Date.now()}_${i}`,
                method: 'sub',
                data: { mode: 'ltpc', instrumentKeys: chunk },
              })
            )
          );
        }
        this.subscribedCount = this.keyToTicker.size;
        pushedLive = addedKeys.length > 0 || removedKeys.length > 0;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Upstox option sub/unsub failed';
      }
    }

    return {
      total: next.size,
      added: addedKeys.length,
      removed: removedKeys.length,
      pushedLive,
    };
  }

  public setConfig(accessToken: string, tickers?: string[]): void {
    const clean = accessToken.replace(/^Bearer\s+/i, '').trim();
    if (!clean) {
      this.disconnect();
      return;
    }
    if (tickers && tickers.length > 0) {
      this.setTargetTickers(tickers);
    }
    const tokenChanged = clean !== this.accessToken;
    this.accessToken = clean;
    this.manualDisconnected = false;

    if (tokenChanged && this.ws) {
      this.teardownSocket();
    }
    if (!this.connected && !this.connecting) {
      void this.connect();
    }
  }

  public disconnect(): void {
    this.manualDisconnected = true;
    this.accessToken = '';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownSocket();
  }

  private teardownSocket(): void {
    this.connected = false;
    this.connecting = false;
    this.subscribedCount = 0;
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.removeAllListeners();
        sock.on('error', () => {
          // Absorb async close/abort error emitted when tearing down a CONNECTING socket
        });
        if (sock.readyState === WebSocket.CONNECTING) {
          sock.terminate();
        } else if (sock.readyState === WebSocket.OPEN) {
          sock.close();
        }
      } catch {}
    }
  }

  public addListener(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getLatestTicks(): FyersTickUpdate[] {
    return Array.from(this.latestTicks.values());
  }

  public getStatus(): UpstoxWsStatus {
    return {
      brokerId: 'UPSTOX',
      connected: this.connected,
      connecting: this.connecting,
      subscribedCount: this.subscribedCount,
      ticksReceived: this.ticksReceived,
      lastTickAtMs: this.lastTickAtMs,
      lastError: this.lastError,
    };
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnected || !this.accessToken || this.reconnectTimer) return;
    const delayMs = Math.min(30_000, 2000 * 2 ** Math.min(4, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
  }

  public async connect(): Promise<void> {
    if (this.manualDisconnected || !this.accessToken || this.connecting || this.connected) return;
    this.connecting = true;
    this.lastError = null;

    try {
      // 1. Resolve NSE_EQ + Index instrument keys for target tickers
      const eqMap = await getUpstoxEqKeyMap();
      const keyMap = new Map<string, string>();

      for (const [label, key] of Object.entries(UPSTOX_SPOT_INDEX_KEYS)) {
        if (!keyMap.has(key)) keyMap.set(key, label);
      }
      for (const t of this.targetTickers) {
        const idxKey = UPSTOX_SPOT_INDEX_KEYS[t];
        if (idxKey) {
          keyMap.set(idxKey, t);
          continue;
        }
        const eqKey = eqMap[t];
        if (eqKey) {
          keyMap.set(eqKey, t);
        }
      }
      for (const [extraKey, extraLabel] of this.extraInstrumentKeys.entries()) {
        if (!keyMap.has(extraKey)) keyMap.set(extraKey, extraLabel);
      }
      this.keyToTicker = keyMap;
      const allKeys = Array.from(keyMap.keys());
      if (allKeys.length === 0) {
        this.connecting = false;
        this.lastError = 'No Upstox NSE instrument keys resolved.';
        return;
      }

      // 2. Request authorized v3 WebSocket URL
      const authResp = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(7000),
      });
      const authJson = (await authResp.json().catch(() => null)) as {
        status?: string;
        data?: { authorizedRedirectUri?: string; authorized_redirect_uri?: string };
        errors?: Array<{ message?: string }>;
      } | null;

      const wsUrl =
        authJson?.data?.authorizedRedirectUri || authJson?.data?.authorized_redirect_uri;
      if (!authResp.ok || !wsUrl) {
        this.connecting = false;
        this.lastError =
          authJson?.errors?.[0]?.message ||
          `Upstox WS authorize HTTP ${authResp.status}`;
        this.scheduleReconnect();
        return;
      }

      // 3. Open binary protobuf WebSocket
      const ws = new WebSocket(wsUrl, { followRedirects: true });
      this.ws = ws;

      ws.on('open', () => {
        this.connected = true;
        this.connecting = false;
        this.reconnectAttempt = 0;
        this.lastError = null;
        this.subscribedCount = allKeys.length;

        // Subscribe in chunks of 100 instruments (LTPC mode supports full Nifty 500 cleanly)
        for (let i = 0; i < allKeys.length; i += 100) {
          const chunk = allKeys.slice(i, i + 100);
          const frame = {
            guid: `indus_desk_${i}`,
            method: 'sub',
            data: {
              mode: 'ltpc',
              instrumentKeys: chunk,
            },
          };
          ws.send(Buffer.from(JSON.stringify(frame)));
        }
      });

      ws.on('message', (data: WebSocket.RawData) => {
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data as ArrayBuffer);
        if (buf.length < 4) return;
        const updates = decodeFeedResponseMap(buf);
        const now = Date.now();
        for (const u of updates) {
          const ticker = this.keyToTicker.get(u.key);
          if (!ticker) continue;
          const prevClose = u.cp && u.cp > 0 ? u.cp : undefined;
          const changeAbs = prevClose ? Number((u.ltp - prevClose).toFixed(2)) : 0;
          const changePct = prevClose
            ? Number((((u.ltp - prevClose) / prevClose) * 100).toFixed(2))
            : 0;
          const tick: FyersTickUpdate = {
            symbol: ticker,
            brokerSymbol: u.key,
            ltp: Number(u.ltp.toFixed(2)),
            changeAbs,
            changePct,
            ...(prevClose ? { prevClose } : {}),
            volume: 0,
            timestampMs: u.ltt && u.ltt > 1e11 ? u.ltt : now,
            timestamp: now,
          };
          this.ticksReceived += 1;
          this.lastTickAtMs = now;
          this.latestTicks.set(ticker, tick);
          for (const listener of this.listeners) {
            try {
              listener(tick);
            } catch {}
          }
        }
      });

      ws.on('error', (err) => {
        if (this.ws !== ws) return;
        this.lastError = err.message || 'Upstox WebSocket error';
      });

      ws.on('close', () => {
        if (this.ws !== ws) return;
        this.connected = false;
        this.connecting = false;
        this.ws = null;
        this.scheduleReconnect();
      });
    } catch (err) {
      this.connected = false;
      this.connecting = false;
      this.lastError = err instanceof Error ? err.message : 'Upstox WebSocket connect failed';
      this.scheduleReconnect();
    }
  }
}

export const upstoxWebSocketManager = new UpstoxWebSocketManager();
