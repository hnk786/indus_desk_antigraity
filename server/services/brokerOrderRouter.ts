import {
  appendAlgoAudit,
  evaluatePreTradeRiskGate,
  getAlgoRiskConfig,
  setRuntimeBrokerSession,
  type AlgoOrderRequest,
} from './algoRiskGuard.js';
import { parseVirtualFnoSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import { resolveUpstoxFoInstrumentKey } from './fnoInstrumentResolver.ts';

export interface BrokerRoutingCredentials {
  brokerId: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
  apiKey?: string;
  accessToken: string;
  clientId?: string;
}

export interface BrokerOrderResult {
  ok: boolean;
  broker: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
  orderId?: string;
  slOrderId?: string;
  status: 'FILLED' | 'OPEN' | 'BLOCKED' | 'FAILED';
  message: string;
  raw?: unknown;
}

function toFyersSymbol(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  const parsed = parseVirtualFnoSymbol(clean);
  if (parsed?.kind === 'OPT' && parsed.expirySelector && parsed.strike && parsed.optionType) {
    // Format YYYY-MM-DD -> YYMMMDD or YY<M><DD> for NSE monthly/weekly Fyers option symbol
    const d = new Date(`${parsed.expirySelector}T00:00:00Z`);
    const yy = String(d.getUTCFullYear()).slice(-2);
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const mmm = months[d.getUTCMonth()] ?? 'JAN';
    const strikeStr = Number.isInteger(parsed.strike)
      ? String(parsed.strike)
      : String(parsed.strike);
    return `NSE:${parsed.underlying.replace(/\s+/g, '')}${yy}${mmm}${strikeStr}${parsed.optionType}`;
  }
  if (/^(NSE|NFO|BSE|MCX):/.test(clean)) return clean;
  const eq = clean.replace(/^NSE:/, '').replace(/-EQ$/, '');
  return `NSE:${eq}-EQ`;
}

function toUpstoxProduct(product: AlgoOrderRequest['productType']): 'I' | 'D' {
  return product === 'INTRADAY' ? 'I' : 'D';
}

function toFyersProduct(product: AlgoOrderRequest['productType']): 'INTRADAY' | 'CNC' | 'MARGIN' {
  if (product === 'INTRADAY') return 'INTRADAY';
  if (product === 'NRML') return 'MARGIN';
  return 'CNC';
}

async function resolveUpstoxInstrumentKey(symbol: string, accessToken: string): Promise<string> {
  const clean = symbol.trim().toUpperCase();
  if (clean.includes('|')) return clean;
  const parsed = parseVirtualFnoSymbol(clean);
  if (parsed?.kind === 'OPT' && parsed.optionType && parsed.strike) {
    const foKey = await resolveUpstoxFoInstrumentKey({
      underlying: parsed.underlying,
      instrument: parsed.optionType,
      strike: parsed.strike,
      expiryDate: parsed.expirySelector || undefined,
    });
    if (foKey) return foKey;
  }
  try {
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?symbol=${encodeURIComponent(`NSE_EQ:${clean}`)}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    const json = (await res.json()) as { data?: Record<string, { instrument_token?: string }> };
    const first = json?.data ? Object.values(json.data)[0] : undefined;
    if (first?.instrument_token) return first.instrument_token;
  } catch {
    // Fallback below
  }
  return `NSE_EQ|${clean}`;
}

async function sendUpstoxOrder(
  accessToken: string,
  req: AlgoOrderRequest,
  instrumentKey: string,
  tag: string
): Promise<{ ok: boolean; orderId?: string; message: string; raw?: unknown }> {
  const res = await fetch('https://api-hft.upstox.com/v2/order/place', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      quantity: Math.max(1, Math.round(req.qty)),
      product: toUpstoxProduct(req.productType),
      validity: 'DAY',
      price: req.orderType === 'MARKET' || req.orderType === 'SL-M' ? 0 : req.price ?? 0,
      tag: tag.slice(0, 20),
      instrument_token: instrumentKey,
      order_type: req.orderType,
      transaction_type: req.side,
      disclosed_quantity: 0,
      trigger_price: req.triggerPrice ?? 0,
      is_amo: false,
    }),
  });
  const json = (await res.json()) as {
    status?: string;
    data?: { order_id?: string };
    errors?: Array<{ message?: string }>;
  };
  if (!res.ok || json.status === 'error') {
    const errMsg = json.errors?.[0]?.message || `Upstox order rejected (${res.status})`;
    return { ok: false, message: errMsg, raw: json };
  }
  return {
    ok: true,
    orderId: json.data?.order_id,
    message: 'Upstox order placed',
    raw: json,
  };
}

async function sendFyersOrder(
  appId: string,
  accessToken: string,
  req: AlgoOrderRequest,
  tag: string
): Promise<{ ok: boolean; orderId?: string; message: string; raw?: unknown }> {
  const fyersType =
    req.orderType === 'LIMIT' ? 1 : req.orderType === 'SL' ? 3 : req.orderType === 'SL-M' ? 4 : 2;
  const res = await fetch('https://api-t1.fyers.in/api/v3/orders/sync', {
    method: 'POST',
    headers: {
      Authorization: `${appId}:${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      symbol: toFyersSymbol(req.symbol),
      qty: Math.max(1, Math.round(req.qty)),
      type: fyersType,
      side: req.side === 'BUY' ? 1 : -1,
      productType: toFyersProduct(req.productType),
      limitPrice: req.orderType === 'LIMIT' || req.orderType === 'SL' ? req.price ?? 0 : 0,
      stopPrice: req.orderType === 'SL' || req.orderType === 'SL-M' ? req.triggerPrice ?? 0 : 0,
      validity: 'DAY',
      disclosedQty: 0,
      offlineOrder: false,
      orderTag: tag.replace(/[^a-zA-Z0-9]/g, '').slice(0, 18) || 'INDUSALGO',
    }),
  });
  const json = (await res.json()) as { s?: string; id?: string; message?: string };
  if (!res.ok || json.s !== 'ok') {
    return {
      ok: false,
      message: json.message || `Fyers order rejected (${res.status})`,
      raw: json,
    };
  }
  return { ok: true, orderId: json.id, message: 'Fyers order placed', raw: json };
}

export async function routeAlgoOrder(
  creds: BrokerRoutingCredentials,
  req: AlgoOrderRequest,
  context: Parameters<typeof evaluatePreTradeRiskGate>[1]
): Promise<BrokerOrderResult> {
  if (creds.brokerId === 'FIVEPAISA') {
    const msg = '5paisa is enabled for Market Data API only (read-only). Live order placement is disabled.';
    appendAlgoAudit({
      symbol: req.symbol.toUpperCase(),
      side: req.side,
      qty: req.qty,
      productType: req.productType,
      strategyId: req.strategyId ?? 'MANUAL',
      gateStatus: 'BLOCKED',
      reason: msg,
      broker: 'FIVEPAISA',
    });
    return { ok: false, broker: 'FIVEPAISA', status: 'BLOCKED', message: msg };
  }
  setRuntimeBrokerSession(creds);
  const gate = evaluatePreTradeRiskGate(req, context);
  if (!gate.allowed) {
    appendAlgoAudit({
      symbol: req.symbol.toUpperCase(),
      side: req.side,
      qty: req.qty,
      productType: req.productType,
      strategyId: req.strategyId ?? 'MANUAL',
      gateStatus: 'BLOCKED',
      reason: gate.reason,
      broker: creds.brokerId,
    });
    return {
      ok: false,
      broker: creds.brokerId,
      status: 'BLOCKED',
      message: gate.reason,
    };
  }

  try {
    let entryRes: { ok: boolean; orderId?: string; message: string; raw?: unknown };
    let instrumentKey = req.symbol.toUpperCase();

    if (creds.brokerId === 'UPSTOX') {
      instrumentKey = await resolveUpstoxInstrumentKey(req.symbol, creds.accessToken);
      entryRes = await sendUpstoxOrder(creds.accessToken, req, instrumentKey, gate.idempotencyKey);
    } else {
      entryRes = await sendFyersOrder(
        creds.apiKey || '',
        creds.accessToken,
        req,
        gate.idempotencyKey
      );
    }

    if (!entryRes.ok) {
      appendAlgoAudit({
        symbol: req.symbol.toUpperCase(),
        side: req.side,
        qty: req.qty,
        productType: req.productType,
        strategyId: req.strategyId ?? 'MANUAL',
        gateStatus: 'FAILED',
        reason: entryRes.message,
        broker: creds.brokerId,
      });
      return {
        ok: false,
        broker: creds.brokerId,
        status: 'FAILED',
        message: entryRes.message,
        raw: entryRes.raw,
      };
    }

    // Optional automatic protective SL order on exchange
    let slOrderId: string | undefined;
    const cfg = getAlgoRiskConfig();
    if (cfg.autoSlOnExchange && req.stopLossPrice && req.stopLossPrice > 0) {
      const slReq: AlgoOrderRequest = {
        symbol: req.symbol,
        side: req.side === 'BUY' ? 'SELL' : 'BUY',
        qty: req.qty,
        orderType: 'SL-M',
        productType: req.productType,
        triggerPrice: Number(req.stopLossPrice.toFixed(2)),
        strategyId: `${req.strategyId ?? 'ALGO'}_SL`,
      };
      const slRes =
        creds.brokerId === 'UPSTOX'
          ? await sendUpstoxOrder(creds.accessToken, slReq, instrumentKey, `SL_${gate.idempotencyKey}`)
          : await sendFyersOrder(creds.apiKey || '', creds.accessToken, slReq, `SL${Date.now()}`);
      if (slRes.ok) slOrderId = slRes.orderId;
    }

    appendAlgoAudit({
      symbol: req.symbol.toUpperCase(),
      side: req.side,
      qty: req.qty,
      productType: req.productType,
      strategyId: req.strategyId ?? 'MANUAL',
      gateStatus: 'FILLED',
      reason: slOrderId
        ? `Entry placed + Exchange SL armed (${slOrderId})`
        : 'Entry order placed on broker',
      broker: creds.brokerId,
      brokerOrderId: entryRes.orderId,
      slOrderId,
    });

    return {
      ok: true,
      broker: creds.brokerId,
      orderId: entryRes.orderId,
      slOrderId,
      status: 'FILLED',
      message: entryRes.message,
      raw: entryRes.raw,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Broker order request failed.';
    appendAlgoAudit({
      symbol: req.symbol.toUpperCase(),
      side: req.side,
      qty: req.qty,
      productType: req.productType,
      strategyId: req.strategyId ?? 'MANUAL',
      gateStatus: 'FAILED',
      reason: msg,
      broker: creds.brokerId,
    });
    return {
      ok: false,
      broker: creds.brokerId,
      status: 'FAILED',
      message: msg,
    };
  }
}

export async function fetchBrokerOrderBook(creds: BrokerRoutingCredentials): Promise<{
  ok: boolean;
  orders: Array<{
    orderId: string;
    symbol: string;
    side: string;
    qty: number;
    status: string;
    price: number;
    product: string;
  }>;
  error?: string;
}> {
  try {
    if (creds.brokerId === 'UPSTOX') {
      const res = await fetch('https://api.upstox.com/v2/order/retrieve-all', {
        headers: { Authorization: `Bearer ${creds.accessToken}`, Accept: 'application/json' },
      });
      const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
      if (!res.ok) return { ok: false, orders: [], error: `Upstox order book error (${res.status})` };
      const orders = (Array.isArray(json.data) ? json.data : []).map((o) => ({
        orderId: String(o.order_id ?? ''),
        symbol: String(o.trading_symbol ?? o.tradingsymbol ?? ''),
        side: String(o.transaction_type ?? ''),
        qty: Number(o.quantity ?? 0),
        status: String(o.status ?? ''),
        price: Number(o.average_price ?? o.price ?? 0),
        product: String(o.product ?? ''),
      }));
      return { ok: true, orders };
    }

    if (creds.brokerId === 'FIVEPAISA') {
      return {
        ok: false,
        orders: [],
        error: '5paisa is enabled for Market Data API only (read-only). Trading order book is disabled.',
      };
    }

    const res = await fetch('https://api-t1.fyers.in/api/v3/orders', {
      headers: { Authorization: `${creds.apiKey || ''}:${creds.accessToken}` },
    });
    const json = (await res.json()) as { orderBook?: Array<Record<string, unknown>> };
    if (!res.ok) return { ok: false, orders: [], error: `Fyers order book error (${res.status})` };
    const orders = (Array.isArray(json.orderBook) ? json.orderBook : []).map((o) => ({
      orderId: String(o.id ?? ''),
      symbol: String(o.symbol ?? ''),
      side: Number(o.side) === 1 ? 'BUY' : 'SELL',
      qty: Number(o.qty ?? 0),
      status: String(o.status ?? ''),
      price: Number(o.tradedPrice ?? o.limitPrice ?? 0),
      product: String(o.productType ?? ''),
    }));
    return { ok: true, orders };
  } catch (err) {
    return {
      ok: false,
      orders: [],
      error: err instanceof Error ? err.message : 'Failed to load broker order book.',
    };
  }
}

export async function panicSquareOffBrokerPositions(
  creds: BrokerRoutingCredentials
): Promise<{ ok: boolean; closedCount: number; message: string }> {
  try {
    if (creds.brokerId === 'UPSTOX') {
      const res = await fetch('https://api.upstox.com/v2/order/positions/exit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { status?: string; data?: unknown[] };
      const count = Array.isArray(json.data) ? json.data.length : 0;
      appendAlgoAudit({
        symbol: 'ALL_POSITIONS',
        side: 'SELL',
        qty: count,
        productType: 'INTRADAY',
        strategyId: 'PANIC_EXIT',
        gateStatus: res.ok ? 'FILLED' : 'FAILED',
        reason: res.ok ? `Upstox panic exit dispatched (${count} orders).` : 'Upstox panic exit failed.',
        broker: 'UPSTOX',
      });
      return { ok: res.ok, closedCount: count, message: res.ok ? 'Upstox panic exit sent.' : 'Upstox panic exit failed.' };
    }

    if (creds.brokerId === 'FIVEPAISA') {
      const msg = '5paisa is enabled for Market Data API only (read-only). Live square-off is disabled.';
      appendAlgoAudit({
        symbol: 'ALL_POSITIONS',
        side: 'SELL',
        qty: 0,
        productType: 'INTRADAY',
        strategyId: 'PANIC_EXIT',
        gateStatus: 'BLOCKED',
        reason: msg,
        broker: 'FIVEPAISA',
      });
      return { ok: false, closedCount: 0, message: msg };
    }

    const res = await fetch('https://api-t1.fyers.in/api/v3/positions', {
      method: 'DELETE',
      headers: {
        Authorization: `${creds.apiKey || ''}:${creds.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ exit_all: 1 }),
    });
    appendAlgoAudit({
      symbol: 'ALL_POSITIONS',
      side: 'SELL',
      qty: 0,
      productType: 'INTRADAY',
      strategyId: 'PANIC_EXIT',
      gateStatus: res.ok ? 'FILLED' : 'FAILED',
      reason: res.ok ? 'Fyers exit_all panic square-off sent.' : 'Fyers panic square-off failed.',
      broker: 'FYERS',
    });
    return { ok: res.ok, closedCount: 0, message: res.ok ? 'Fyers panic exit sent.' : 'Fyers panic exit failed.' };
  } catch (err) {
    return {
      ok: false,
      closedCount: 0,
      message: err instanceof Error ? err.message : 'Panic square-off failed.',
    };
  }
}
