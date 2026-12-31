import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MarketDataset } from '../../src/types/market.ts';
import { getFuturesWarehouseDb } from '../db/futuresWarehouseDb.ts';
import { getGiftNiftyDb, type GiftSnapshotRecord } from '../db/giftNiftyDb.ts';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import {
  computeGapFillAnalytics,
  computeGiftIntel,
  detectTvFeedFreshness,
  getIstDateParts,
  type GapFillAnalytics,
  type GiftDataSource,
  type GiftNiftyIntelSnapshot,
} from '../engines/giftNiftyEngine.ts';
import { emitAlert } from './alertHubService.ts';
import { getGlobalPulseSnapshot } from './globalPulseService.ts';

interface GiftConfigFile {
  webhookToken: string;
  publicBaseUrl?: string;
  manualOverride?: {
    price: number;
    setAtIso: string;
    dateIst: string;
    note?: string;
  } | null;
  session2Close?: {
    price: number;
    dateIst: string;
    setAtIso: string;
  } | null;
}

const CONFIG_PATH = path.join(process.cwd(), 'server', 'data', 'gift-nifty-config.json');

export const TV_ALERT_JSON_TEMPLATE = JSON.stringify(
  {
    symbol: '{{ticker}}',
    price: '{{close}}',
    open: '{{open}}',
    high: '{{high}}',
    low: '{{low}}',
    volume: '{{volume}}',
    interval: '{{interval}}',
    time: '{{time}}',
    timenow: '{{timenow}}',
  },
  null,
  2,
).replace(/"\{\{(close|open|high|low|volume)\}\}"/g, '{{$1}}');

export const TV_PINE_HEARTBEAT_SNIPPET = `//@version=6
indicator("VectorEdge GIFT Nifty Feed", overlay=true)
// Apply on NSEIX:NIFTY1! (1m chart) and create alert: "Once Per Bar Close"
// Alert condition: "Any alert() function call"
isS2End = (hour(time, "Asia/Kolkata") == 2 and minute(time, "Asia/Kolkata") >= 40)
msg = '{"symbol":"' + syminfo.tickerid + '","price":' + str.tostring(close) +
      ',"open":' + str.tostring(open) + ',"high":' + str.tostring(high) +
      ',"low":' + str.tostring(low) + ',"volume":' + str.tostring(nz(volume)) +
      ',"interval":"' + timeframe.period + '","time":' + str.tostring(time) +
      ',"timenow":' + str.tostring(timenow) +
      (isS2End ? ',"session":"S2_CLOSE"' : '') + '}'
alert(msg, alert.freq_once_per_bar_close)`;

function loadConfig(): GiftConfigFile {
  if (process.env.NODE_TEST_CONTEXT) {
    return { webhookToken: process.env.GIFT_NIFTY_WEBHOOK_TOKEN || '' };
  }
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<GiftConfigFile>;
      if (parsed && typeof parsed.webhookToken === 'string') {
        return {
          webhookToken: parsed.webhookToken,
          publicBaseUrl: parsed.publicBaseUrl,
          manualOverride: parsed.manualOverride ?? null,
          session2Close: parsed.session2Close ?? null,
        };
      }
    }
  } catch {
    // ignore corrupt config
  }
  return { webhookToken: '' };
}

function saveConfig(cfg: GiftConfigFile): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

let config: GiftConfigFile = loadConfig();
let lastQuoteState: {
  price: number;
  source: GiftDataSource;
  sourceDetail: string;
  tsMs: number;
  isDelayed: boolean;
  feedLagSec: number | null;
} | null = null;
let lastPruneMs = 0;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
const loggedSlotsToday = new Set<string>();

function getEffectiveToken(): string {
  return (process.env.GIFT_NIFTY_WEBHOOK_TOKEN || config.webhookToken || '').trim();
}

export function verifyGiftWebhookToken(candidate: string | undefined | null): boolean {
  const expected = getEffectiveToken();
  const provided = String(candidate ?? '').trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getGiftWebhookMeta(): {
  configured: boolean;
  tokenPreview: string | null;
  publicBaseUrl: string;
  alertJsonTemplate: string;
  pineSnippet: string;
} {
  const tok = getEffectiveToken();
  return {
    configured: tok.length >= 16,
    tokenPreview: tok.length >= 8 ? `${tok.slice(0, 4)}…${tok.slice(-4)}` : null,
    publicBaseUrl: config.publicBaseUrl || '',
    alertJsonTemplate: TV_ALERT_JSON_TEMPLATE,
    pineSnippet: TV_PINE_HEARTBEAT_SNIPPET,
  };
}

export function rotateGiftWebhookToken(publicBaseUrl?: string): {
  ok: true;
  token: string;
  webhookPath: string;
  webhookUrlExample: string;
  alertJsonTemplate: string;
  pineSnippet: string;
} {
  const token = crypto.randomBytes(24).toString('hex');
  config.webhookToken = token;
  if (typeof publicBaseUrl === 'string' && publicBaseUrl.trim()) {
    config.publicBaseUrl = publicBaseUrl.trim().replace(/\/+$/, '');
  }
  saveConfig(config);
  const base = config.publicBaseUrl || 'https://YOUR-PUBLIC-HTTPS-DOMAIN';
  const webhookPath = `/api/intelligence/gift-nifty/ingest?token=${token}`;
  return {
    ok: true,
    token,
    webhookPath,
    webhookUrlExample: `${base}${webhookPath}`,
    alertJsonTemplate: TV_ALERT_JSON_TEMPLATE,
    pineSnippet: TV_PINE_HEARTBEAT_SNIPPET,
  };
}

export function resolveNiftyPrevCloseAndBasis(dataset: MarketDataset | null): {
  niftyPrevClose: number;
  nearBasisPts: number;
  basisSource: string;
} {
  let niftyPrevClose = 0;
  let nearBasisPts = 0;
  let basisSource = 'none';

  const niftyTape = dataset?.tape?.find((t) =>
    /^NIFTY\s*50$/i.test(String(t.symbol || '').trim()),
  );
  if (niftyTape && Number.isFinite(niftyTape.lastValue) && niftyTape.lastValue > 1000) {
    niftyPrevClose = niftyTape.lastValue;
  }

  try {
    const futDb = getFuturesWarehouseDb();
    const contracts = futDb.listContracts({ underlying: 'NIFTY', activeOnly: true });
    const near = contracts.find((c) => c.seriesRank === 'NEAR') ?? contracts[0];
    if (near) {
      const bar =
        futDb.getLatestBarForContract(near.contractKey, '1d') ??
        futDb.getLatestBarForContract(near.contractKey, '15m');
      if (bar) {
        if (niftyPrevClose <= 0 && bar.spotClose && bar.spotClose > 1000) {
          niftyPrevClose = bar.spotClose;
        }
        if (
          typeof bar.basisInr === 'number' &&
          Number.isFinite(bar.basisInr) &&
          typeof bar.basisPct === 'number' &&
          Math.abs(bar.basisPct) <= 4
        ) {
          nearBasisPts = bar.basisInr;
          basisSource = `futures_warehouse.db (${near.expiryDateIst} ${bar.tradeDateIst})`;
        } else if (bar.spotClose && bar.spotClose > 1000 && bar.close > 1000) {
          const diff = bar.close - bar.spotClose;
          const pct = (diff / bar.spotClose) * 100;
          if (Math.abs(pct) <= 4) {
            nearBasisPts = diff;
            basisSource = `futures_warehouse.db (${near.expiryDateIst} diff)`;
          }
        }
      }
    }
  } catch {
    // non-fatal when futures warehouse unavailable
  }

  if (niftyPrevClose <= 0) {
    try {
      const ohlcv = getOhlcvWarehouseDb();
      const row = ohlcv
        .prepare(
          `SELECT close FROM ohlcv_bars
           WHERE symbol IN ('NIFTY 50', '^NSEI', 'NIFTY') AND interval = '1d'
           ORDER BY ts_ms DESC LIMIT 1`,
        )
        .get() as { close?: number } | undefined;
      if (row?.close && Number.isFinite(row.close) && row.close > 1000) {
        niftyPrevClose = Number(row.close);
      }
    } catch {
      // non-fatal
    }
  }

  if (niftyPrevClose <= 0) {
    niftyPrevClose = 24000;
    basisSource = 'fallback_reference';
  }

  return { niftyPrevClose, nearBasisPts, basisSource };
}

function hydrateQuoteFromDbIfNeeded(): void {
  if (lastQuoteState) return;
  if (config.manualOverride && config.manualOverride.price > 0) {
    const todayIst = getIstDateParts(Date.now()).dateIst;
    if (config.manualOverride.dateIst === todayIst) {
      lastQuoteState = {
        price: config.manualOverride.price,
        source: 'MANUAL',
        sourceDetail: config.manualOverride.note
          ? `Manual override: ${config.manualOverride.note}`
          : `Manual override (${config.manualOverride.setAtIso.slice(11, 16)} UTC)`,
        tsMs: Date.parse(config.manualOverride.setAtIso) || Date.now(),
        isDelayed: false,
        feedLagSec: null,
      };
      return;
    }
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    const latest = getGiftNiftyDb().getLatestTick({ excludeManual: true });
    if (latest && Date.now() - latest.tsMs <= 18 * 3600_000) {
      lastQuoteState = {
        price: latest.price,
        source: latest.source,
        sourceDetail: `${latest.symbol} (${latest.source})`,
        tsMs: latest.tsMs,
        isDelayed: latest.isDelayed,
        feedLagSec: latest.lagSec,
      };
    }
  } catch {
    // non-fatal
  }
}

export async function getGiftNiftyIntelSnapshot(
  getDataset: () => MarketDataset | null,
  forceRefresh = false,
): Promise<GiftNiftyIntelSnapshot & { webhook: ReturnType<typeof getGiftWebhookMeta> }> {
  hydrateQuoteFromDbIfNeeded();
  const ds = getDataset();
  const [globalPulse] = await Promise.all([getGlobalPulseSnapshot(forceRefresh).catch(() => null)]);
  const { niftyPrevClose, nearBasisPts, basisSource } = resolveNiftyPrevCloseAndBasis(ds);

  const nowMs = Date.now();
  // Expire stale live TV / manual quotes older than 18 hours back to honest MODEL_EST
  const activeQuote =
    lastQuoteState && nowMs - lastQuoteState.tsMs <= 18 * 3600_000 ? lastQuoteState : null;

  const snap = computeGiftIntel({
    nowMs,
    livePrice: activeQuote?.price ?? null,
    source: activeQuote?.source ?? 'MODEL_EST',
    sourceDetail: activeQuote?.sourceDetail,
    isDelayed: activeQuote?.isDelayed ?? false,
    feedLagSec: activeQuote?.feedLagSec ?? null,
    niftyPrevClose,
    nearBasisPts,
    basisSource,
    session2Close: config.session2Close?.price ?? null,
    globalPulse,
  });

  return { ...snap, webhook: getGiftWebhookMeta() };
}

function maybeEmitGiftAlerts(snap: GiftNiftyIntelSnapshot): void {
  if (process.env.NODE_TEST_CONTEXT || snap.alertTriggers.length === 0) return;
  const { dateIst, hhmm } = getIstDateParts(Date.now());
  // Emit proactive pre-open/overnight alerts across active GIFT monitoring window
  if (hhmm >= 930 && hhmm < 1530) return;

  for (const trig of snap.alertTriggers) {
    const kind = trig.split(':')[0];
    emitAlert({
      section: 'MARKET_INTEL',
      severity: Math.abs(snap.trueGapPts) >= 140 ? 'SIGNAL' : 'INFO',
      title: `🌏 GIFT Nifty [${snap.source}] ${snap.trueGapPts >= 0 ? '+' : ''}${snap.trueGapPts} pts (${snap.divergenceLabel})`,
      body: `${snap.playbook.headline} · ${snap.divergenceNote} · ETF SMIN-INDA: ${snap.etfBreadth.sminMinusIndaPct ?? 'n/a'}%`,
      ticker: 'NIFTY',
      dedupeKey: `gift:${dateIst}:${kind}`,
      cooldownMs: 30 * 60_000,
    });
  }
}

export async function ingestTradingViewGiftTick(params: {
  payload: Record<string, unknown>;
  getDataset: () => MarketDataset | null;
}): Promise<GiftNiftyIntelSnapshot & { webhook: ReturnType<typeof getGiftWebhookMeta> }> {
  const p = params.payload;
  const rawPrice = Number(p.price ?? p.close);
  if (!Number.isFinite(rawPrice) || rawPrice < 5000 || rawPrice > 100_000) {
    throw new Error('Invalid GIFT Nifty price (expected 5,000–100,000).');
  }
  const receivedAtMs = Date.now();
  const freshness = detectTvFeedFreshness({
    barTimeRaw: p.time,
    timeNowRaw: p.timenow,
    receivedAtMs,
  });
  const symbol = String(p.symbol || 'NSEIX:NIFTY1!').trim().toUpperCase().slice(0, 40);
  const { dateIst, hhmm } = getIstDateParts(receivedAtMs);
  const numOrNull = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  if (!process.env.NODE_TEST_CONTEXT) {
    const db = getGiftNiftyDb();
    db.insertTick({
      tsMs: freshness.barTimeMs,
      tradeDateIst: dateIst,
      source: freshness.source,
      symbol,
      price: rawPrice,
      open: numOrNull(p.open),
      high: numOrNull(p.high),
      low: numOrNull(p.low),
      volume: numOrNull(p.volume),
      interval: typeof p.interval === 'string' ? p.interval.slice(0, 10) : null,
      isDelayed: freshness.isDelayed,
      lagSec: freshness.feedLagSec,
    });
    if (receivedAtMs - lastPruneMs > 6 * 3600_000) {
      db.pruneOldTicks(receivedAtMs);
      lastPruneMs = receivedAtMs;
    }
  }

  // Capture end-of-Session-2 reference close automatically
  const isS2Close =
    String(p.session || '').toUpperCase() === 'S2_CLOSE' || (hhmm >= 235 && hhmm <= 255);
  if (isS2Close) {
    config.session2Close = { price: rawPrice, dateIst, setAtIso: new Date(receivedAtMs).toISOString() };
    saveConfig(config);
  }

  // Clear manual override once live TV feed arrives
  if (config.manualOverride) {
    config.manualOverride = null;
    saveConfig(config);
  }

  lastQuoteState = {
    price: rawPrice,
    source: freshness.source,
    sourceDetail: `${symbol} · ${freshness.isDelayed ? `Delayed ~${Math.round((freshness.feedLagSec ?? 0) / 60)}m` : 'Real-time webhook'}`,
    tsMs: receivedAtMs,
    isDelayed: freshness.isDelayed,
    feedLagSec: freshness.feedLagSec,
  };

  const snap = await getGiftNiftyIntelSnapshot(params.getDataset, false);
  maybeEmitGiftAlerts(snap);
  return snap;
}

export async function setManualGiftOverride(params: {
  price: number;
  session2Close?: number | null;
  note?: string;
  getDataset: () => MarketDataset | null;
}): Promise<GiftNiftyIntelSnapshot & { webhook: ReturnType<typeof getGiftWebhookMeta> }> {
  const price = Number(params.price);
  if (!Number.isFinite(price) || price < 5000 || price > 100_000) {
    throw new Error('Price must be between 5,000 and 100,000.');
  }
  const nowMs = Date.now();
  const { dateIst, timeIst } = getIstDateParts(nowMs);
  const note = typeof params.note === 'string' ? params.note.trim().slice(0, 80) : undefined;
  config.manualOverride = { price, setAtIso: new Date(nowMs).toISOString(), dateIst, note };
  if (
    typeof params.session2Close === 'number' &&
    Number.isFinite(params.session2Close) &&
    params.session2Close >= 5000 &&
    params.session2Close <= 100_000
  ) {
    config.session2Close = {
      price: params.session2Close,
      dateIst,
      setAtIso: new Date(nowMs).toISOString(),
    };
  }
  saveConfig(config);

  lastQuoteState = {
    price,
    source: 'MANUAL',
    sourceDetail: note ? `Manual override (${timeIst} IST): ${note}` : `Manual override @ ${timeIst} IST`,
    tsMs: nowMs,
    isDelayed: false,
    feedLagSec: null,
  };

  if (!process.env.NODE_TEST_CONTEXT) {
    getGiftNiftyDb().insertTick({
      tsMs: nowMs,
      tradeDateIst: dateIst,
      source: 'MANUAL',
      symbol: 'MANUAL:GIFTNIFTY',
      price,
      open: null,
      high: null,
      low: null,
      volume: null,
      interval: null,
      isDelayed: false,
      lagSec: null,
    });
  }

  return getGiftNiftyIntelSnapshot(params.getDataset, false);
}

export async function clearManualGiftOverride(
  getDataset: () => MarketDataset | null,
): Promise<GiftNiftyIntelSnapshot & { webhook: ReturnType<typeof getGiftWebhookMeta> }> {
  config.manualOverride = null;
  saveConfig(config);
  lastQuoteState = null;
  return getGiftNiftyIntelSnapshot(getDataset, false);
}

export function getGiftNiftyHistory(limit = 60): {
  ok: true;
  snapshots: GiftSnapshotRecord[];
  analytics: GapFillAnalytics;
} {
  if (process.env.NODE_TEST_CONTEXT) {
    return { ok: true, snapshots: [], analytics: computeGapFillAnalytics([]) };
  }
  const snapshots = getGiftNiftyDb().listSnapshots(limit);
  return {
    ok: true,
    snapshots,
    analytics: computeGapFillAnalytics(snapshots),
  };
}

export function buildGiftNiftyTelegramBlock(snap: GiftNiftyIntelSnapshot): string {
  const s = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
  const pct = (n: number | null) => (n === null ? 'n/a' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`);
  const srcTag =
    snap.source === 'TV_LIVE'
      ? 'TV LIVE'
      : snap.source === 'TV_DELAYED'
        ? 'TV DELAYED'
        : snap.source === 'MANUAL'
          ? 'MANUAL'
          : 'MODEL EST';

  const keyAdrs = snap.adrParity
    .filter((a) => a.ok && (a.listingType === 'ADR' || a.adrSymbol === 'CTSH' || a.adrSymbol === 'MMYT'))
    .map((a) => `${a.indiaTicker ?? a.adrSymbol} ${pct(a.impliedInrGapPct)}`)
    .join(' · ');

  return [
    `<b>🌏 GIFT Nifty &amp; Overseas India Radar [${srcTag}]</b>`,
    `• Price: <b>${snap.price.toLocaleString('en-IN')}</b> (${snap.sessionLabel})`,
    `• Raw Gap: <b>${s(snap.rawGapPts)} pts</b> | Basis: <code>${s(snap.nearBasisPts)} pts</code> | <b>True Gap: ${s(snap.trueGapPts)} pts (${pct(snap.trueGapPct)})</b>`,
    `• Global vs GIFT: <b>${snap.divergenceLabel}</b> (${s(snap.divergencePts)} pts vs macro ${pct(snap.macroExpectedPct)})`,
    `• Playbook: <b>${snap.playbook.gapClass}</b> — ${snap.playbook.headline}`,
    ...(snap.sessionHandover.label !== 'INSUFFICIENT_DATA'
      ? [`• Handover: ${snap.sessionHandover.note}`]
      : []),
    ...(snap.etfBreadth.sminMinusIndaPct !== null
      ? [`• ETF Breadth (SMIN−INDA): <b>${pct(snap.etfBreadth.sminMinusIndaPct)}</b> (${snap.etfBreadth.label.replace(/_/g, ' ')})`]
      : []),
    ...(keyAdrs ? [`• ADRs (INR Adj): ${keyAdrs}`] : []),
  ].join('\n');
}

async function runSnapshotTick(getDataset: () => MarketDataset | null): Promise<void> {
  const nowMs = Date.now();
  const { dateIst, weekday, hhmm } = getIstDateParts(nowMs);
  if (weekday === 0 || weekday === 6) return;

  const slot =
    hhmm >= 828 && hhmm <= 835
      ? '08:30'
      : hhmm >= 858 && hhmm <= 905
        ? '09:00'
        : null;

  if (slot && !loggedSlotsToday.has(`${dateIst}:${slot}`)) {
    loggedSlotsToday.add(`${dateIst}:${slot}`);
    const snap = await getGiftNiftyIntelSnapshot(getDataset, true).catch(() => null);
    if (snap) {
      getGiftNiftyDb().upsertSnapshot({
        tradeDateIst: dateIst,
        slot,
        capturedAtIso: snap.asOfIso,
        source: snap.source,
        giftPrice: snap.price,
        niftyPrevClose: snap.niftyPrevClose,
        nearBasisPts: snap.nearBasisPts,
        rawGapPts: snap.rawGapPts,
        trueGapPts: snap.trueGapPts,
        divergencePts: snap.divergencePts,
        divergenceLabel: snap.divergenceLabel,
        gapClass: snap.playbook.gapClass,
        globalRiskScore: snap.globalRiskScore,
        sminMinusIndaPct: snap.etfBreadth.sminMinusIndaPct,
        session2Close: snap.sessionHandover.session2Close,
        niftyOpen: null,
        nifty0930Close: null,
        niftyDayHigh: null,
        niftyDayLow: null,
        niftyClose: null,
      });
      maybeEmitGiftAlerts(snap);
    }
  }

  // Capture realized NSE Nifty EOD OHLC around 15:35–15:45 IST
  if (hhmm >= 1535 && hhmm <= 1545 && !loggedSlotsToday.has(`${dateIst}:EOD`)) {
    loggedSlotsToday.add(`${dateIst}:EOD`);
    try {
      const ohlcv = getOhlcvWarehouseDb();
      const row = ohlcv
        .prepare(
          `SELECT open, high, low, close FROM ohlcv_bars
           WHERE symbol IN ('NIFTY 50', '^NSEI', 'NIFTY') AND interval = '1d'
           ORDER BY ts_ms DESC LIMIT 1`,
        )
        .get() as { open?: number; high?: number; low?: number; close?: number } | undefined;
      if (row?.open && row?.close) {
        getGiftNiftyDb().updateRealizedOutcome({
          tradeDateIst: dateIst,
          niftyOpen: Number(row.open),
          niftyDayHigh: row.high ? Number(row.high) : null,
          niftyDayLow: row.low ? Number(row.low) : null,
          niftyClose: Number(row.close),
        });
      }
    } catch {
      // non-fatal
    }
  }
}

export function startGiftNiftyScheduler(getDataset: () => MarketDataset | null): void {
  if (schedulerTimer || process.env.NODE_TEST_CONTEXT) return;
  schedulerTimer = setInterval(() => {
    void runSnapshotTick(getDataset).catch(() => {});
  }, 60_000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  console.log('[GiftNifty] Pre-market snapshot & gap-fill journal scheduler active (08:30 / 09:00 / 15:35 IST)');
}
