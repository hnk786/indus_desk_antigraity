import { getPremarketShockDb, type ShockEventRecord } from '../db/premarketShockDb.ts';
import { getIstDateStr } from '../db/maintenanceService.ts';
import {
  buildSympathyPlaybook,
  classifyShockWindow,
  computeAssetVelocity,
  detectClusterIgnitions,
  evaluateAsiaMinerConfirmation,
  resolveAssetIdFromTradingViewSymbol,
  SHOCK_ASSET_WATCHLIST,
  type PremarketShockSnapshot,
  type ShockAssetDef,
  type ShockAssetTick,
  type ShockSource,
} from '../engines/premarketShockEngine.ts';
import { emitAlert } from './alertHubService.ts';
import { getGiftWebhookMeta } from './giftNiftyService.ts';

export const TV_SHOCK_PINE_SNIPPET = `//@version=6
indicator("VectorEdge Pre-Market Shock Radar", overlay=true)
// Attach to 5m chart on:
// PEPPERSTONE:COPPER, TVC:GOLD, TVC:SILVER, PEPPERSTONE:ALUMINIUM,
// TVC:UKOIL, TVC:USOIL, TVC:NATGAS, PEPPERSTONE:ZINC, TVC:DXY, FX:USDJPY
// Create Alert -> Condition: "Any alert() function call" -> Once Per Bar Close
chg30m = nz((close / close[6] - 1) * 100)
volAvg = ta.sma(nz(volume), 20)
volRatio = volAvg > 0 ? nz(volume) / volAvg : 0.0
isShock = math.abs(chg30m) >= 0.6 or volRatio >= 2.2
// Send every bar when in shock, else send 15m heartbeat
sendTick = isShock or (minute(time) % 15 == 0)
if sendTick
    msg = '{"symbol":"' + syminfo.tickerid + '","price":' + str.tostring(close) +
          ',"volume":' + str.tostring(nz(volume)) + ',"volRatio":' + str.tostring(volRatio, "#.##") +
          ',"chg30mPct":' + str.tostring(chg30m, "#.##") + ',"time":' + str.tostring(time) + '}'
    alert(msg, alert.freq_once_per_bar_close)`;

export const RECOMMENDED_TV_SYMBOLS = [
  'PEPPERSTONE:COPPER',
  'TVC:GOLD',
  'TVC:SILVER',
  'PEPPERSTONE:ALUMINIUM',
  'PEPPERSTONE:ZINC',
  'TVC:UKOIL',
  'TVC:USOIL',
  'TVC:NATGAS',
  'TVC:DXY',
  'FX:USDJPY',
];

const memoryTicks = new Map<string, ShockAssetTick[]>();
let cachedSnap: { tsMs: number; data: PremarketShockSnapshot } | null = null;
let pollInFlight = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let lastPollMs = 0;
let lastPruneMs = 0;

function appendTickToMemory(tick: ShockAssetTick): void {
  const arr = memoryTicks.get(tick.assetId) ?? [];
  arr.push(tick);
  // Keep trailing 240 ticks (~8h at 2m intervals) in memory
  if (arr.length > 240) arr.splice(0, arr.length - 240);
  memoryTicks.set(tick.assetId, arr);
}

function getTicksForAsset(assetId: string, nowMs: number): ShockAssetTick[] {
  const sinceMs = nowMs - 18 * 3600_000;
  let dbTicks: ShockAssetTick[] = [];
  if (!process.env.NODE_TEST_CONTEXT) {
    try {
      dbTicks = getPremarketShockDb().getRecentTicks(assetId, sinceMs);
    } catch {
      dbTicks = [];
    }
  }
  const mem = (memoryTicks.get(assetId) ?? []).filter((t) => t.tsMs >= sinceMs);
  if (dbTicks.length === 0) return mem;
  if (mem.length === 0) return dbTicks;
  const byTs = new Map<number, ShockAssetTick>();
  for (const t of dbTicks) byTs.set(t.tsMs, t);
  for (const t of mem) byTs.set(t.tsMs, t);
  return Array.from(byTs.values()).sort((a, b) => a.tsMs - b.tsMs);
}

async function fetchYahooMetaTick(def: ShockAssetDef, nowMs: number): Promise<ShockAssetTick | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(def.symbol)}?interval=1d&range=5d`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VectorEdge/1.0)', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number; regularMarketTime?: number; regularMarketVolume?: number };
        }>;
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    const price = typeof meta?.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : null;
    if (price === null || price <= 0) return null;
    const mktSec = typeof meta?.regularMarketTime === 'number' && meta.regularMarketTime > 0 ? meta.regularMarketTime : null;
    const lagSec = mktSec ? Math.max(0, Math.round(nowMs / 1000 - mktSec)) : null;
    const source: ShockSource = def.complex === 'FX_RATES' && (lagSec === null || lagSec <= 180) ? 'FX_LIVE' : 'YAHOO_POLL';
    return {
      assetId: def.id,
      tsMs: nowMs,
      price,
      volume: typeof meta?.regularMarketVolume === 'number' ? meta.regularMarketVolume : null,
      volRatio: null,
      source,
      feedLagSec: lagSec,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pollPremarketAssets(): Promise<{ polledCount: number; okCount: number }> {
  if (pollInFlight) return { polledCount: 0, okCount: 0 };
  pollInFlight = true;
  const nowMs = Date.now();
  const collected: ShockAssetTick[] = [];
  try {
    // Polite batches of 6 so Yahoo never rate-limits
    for (let i = 0; i < SHOCK_ASSET_WATCHLIST.length; i += 6) {
      const chunk = SHOCK_ASSET_WATCHLIST.slice(i, i + 6);
      const settled = await Promise.all(chunk.map((def) => fetchYahooMetaTick(def, nowMs)));
      for (const tick of settled) {
        if (tick) {
          collected.push(tick);
          appendTickToMemory(tick);
        }
      }
    }
    if (collected.length > 0 && !process.env.NODE_TEST_CONTEXT) {
      getPremarketShockDb().insertTicks(collected);
      if (nowMs - lastPruneMs > 6 * 3600_000) {
        getPremarketShockDb().pruneOldTicks(nowMs);
        lastPruneMs = nowMs;
      }
    }
    lastPollMs = nowMs;
    const snap = buildCurrentSnapshot(nowMs);
    cachedSnap = { tsMs: nowMs, data: snap };
    persistAndAlertShocks(snap, nowMs);
    return { polledCount: SHOCK_ASSET_WATCHLIST.length, okCount: collected.length };
  } finally {
    pollInFlight = false;
  }
}

function buildCurrentSnapshot(nowMs = Date.now()): PremarketShockSnapshot {
  const win = classifyShockWindow(nowMs);
  const assets = SHOCK_ASSET_WATCHLIST.map((def) =>
    computeAssetVelocity({ def, ticks: getTicksForAsset(def.id, nowMs), nowMs }),
  );
  const activeShocks = assets.filter((a) => a.isActiveShock);
  const clusters = detectClusterIgnitions(assets, nowMs);
  const asia = evaluateAsiaMinerConfirmation(assets);
  const playbook = buildSympathyPlaybook(activeShocks, clusters);

  return {
    asOfIso: new Date(nowMs).toISOString(),
    windowLabel: win.label,
    alertsActive: win.alertsActive,
    assets,
    activeShocks,
    clusters,
    asiaConfirmation: asia.status,
    asiaConfirmationNote: asia.note,
    playbook,
  };
}

function persistAndAlertShocks(snap: PremarketShockSnapshot, nowMs: number): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  const dateIst = getIstDateStr(nowMs);
  const db = getPremarketShockDb();

  // Log & emit cluster ignitions first (highest conviction)
  for (const c of snap.clusters) {
    const key = `cluster:${dateIst}:${c.clusterId}`;
    db.insertEvent({
      id: `shk_${nowMs}_${c.clusterId}`,
      tsMs: nowMs,
      tradeDateIst: dateIst,
      eventKind: 'CLUSTER_IGNITION',
      eventKey: key,
      title: c.title,
      severity: c.severity,
      direction: c.direction,
      assetsJson: JSON.stringify(c.assetMoves),
      beneficiariesJson: JSON.stringify(snap.playbook.beneficiaries.slice(0, 6).map((b) => b.ticker)),
      headwindsJson: JSON.stringify(snap.playbook.headwinds.slice(0, 4).map((h) => h.ticker)),
      asiaConfirmation: c.asiaConfirmation,
      realizedLeaderOpenGapPct: null,
      realizedLeaderClosePct: null,
    });

    if (snap.alertsActive) {
      const moveStr = c.assetMoves
        .map((m) => `${m.label} ${m.chg30mPct !== null ? `${m.chg30mPct >= 0 ? '+' : ''}${m.chg30mPct.toFixed(2)}%` : ''}${m.volRatio ? ` (${m.volRatio.toFixed(1)}×v)` : ''}`)
        .join(' · ');
      const benStr = snap.playbook.beneficiaries.slice(0, 5).map((b) => b.ticker).join(', ') || '—';
      const headStr = snap.playbook.headwinds.slice(0, 3).map((h) => h.ticker).join(', ') || '—';
      const mcxStr = snap.playbook.mcxContracts.map((m) => `${m.symbol}(${m.direction === 'LONG_BIAS' ? '↑' : '↓'})`).join(', ') || '—';
      emitAlert({
        section: 'MARKET_INTEL',
        severity: 'CRITICAL',
        title: `⚡ ${c.title}`,
        body: `${moveStr} | Asia: ${c.asiaConfirmation} | Watch: ${benStr} | MCX: ${mcxStr}`,
        htmlBody: [
          `⚡ <b>${c.title}</b>`,
          `<i>${snap.windowLabel.replace(/_/g, ' ')} · Asia Miners: ${c.asiaConfirmation}</i>`,
          ``,
          `<b>Moves:</b> ${moveStr}`,
          `<b>09:15 Beneficiaries:</b> ${benStr}`,
          `<b>Headwinds:</b> ${headStr}`,
          `<b>09:00 MCX Watch:</b> ${mcxStr}`,
        ].join('\n'),
        dedupeKey: key,
        cooldownMs: 20 * 60_000,
      });
    }
  }

  // Emit single-asset alerts only if no cluster covers that asset
  const covered = new Set(snap.clusters.flatMap((c) => c.triggeredAssets));
  for (const s of snap.activeShocks) {
    if (covered.has(s.id)) continue;
    const key = `asset:${dateIst}:${s.id}:${s.direction}`;
    db.insertEvent({
      id: `shk_${nowMs}_${s.id}`,
      tsMs: nowMs,
      tradeDateIst: dateIst,
      eventKind: 'ASSET_SHOCK',
      eventKey: key,
      title: `${s.label} ${s.direction === 'UP' ? 'SURGE' : 'DROP'} (${s.shockReason ?? ''})`,
      severity: 'ELEVATED',
      direction: s.direction,
      assetsJson: JSON.stringify([{ id: s.id, label: s.label, chg30mPct: s.chg30mPct, volRatio: s.volRatio, source: s.source }]),
      beneficiariesJson: JSON.stringify(snap.playbook.beneficiaries.slice(0, 5).map((b) => b.ticker)),
      headwindsJson: JSON.stringify(snap.playbook.headwinds.slice(0, 3).map((h) => h.ticker)),
      asiaConfirmation: snap.asiaConfirmation,
      realizedLeaderOpenGapPct: null,
      realizedLeaderClosePct: null,
    });

    if (snap.alertsActive) {
      emitAlert({
        section: 'MARKET_INTEL',
        severity: 'SIGNAL',
        title: `🚨 Pre-Market Shock: ${s.label} ${s.direction === 'UP' ? '▲' : '▼'}`,
        body: `${s.shockReason ?? ''} · Source: ${s.source}`,
        dedupeKey: key,
        cooldownMs: 20 * 60_000,
      });
    }
  }
}

export async function getPremarketShockSnapshot(forcePoll = false): Promise<
  PremarketShockSnapshot & {
    webhook: {
      configured: boolean;
      tokenPreview: string | null;
      webhookPathTemplate: string;
      pineSnippet: string;
      recommendedSymbols: string[];
    };
  }
> {
  const nowMs = Date.now();
  if (forcePoll || !cachedSnap || nowMs - lastPollMs > 2 * 60_000) {
    await pollPremarketAssets().catch(() => {});
  }
  const snap = cachedSnap?.data ?? buildCurrentSnapshot(nowMs);
  const meta = getGiftWebhookMeta();
  return {
    ...snap,
    webhook: {
      configured: meta.configured,
      tokenPreview: meta.tokenPreview,
      webhookPathTemplate: '/api/intelligence/premarket-shocks/ingest?token=YOUR_WEBHOOK_TOKEN',
      pineSnippet: TV_SHOCK_PINE_SNIPPET,
      recommendedSymbols: RECOMMENDED_TV_SYMBOLS,
    },
  };
}

export function ingestTradingViewShockTick(payload: Record<string, unknown>): {
  ok: true;
  assetId: string;
  price: number;
  isActiveShock: boolean;
  clustersTriggered: string[];
} {
  const rawSymbol = String(payload.symbol ?? '').trim();
  const def = resolveAssetIdFromTradingViewSymbol(rawSymbol);
  if (!def) {
    throw new Error(`Unsupported TradingView symbol: ${rawSymbol}`);
  }
  const price = Number(payload.price ?? payload.close);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Invalid price value.');
  }
  const nowMs = Date.now();
  const volRaw = Number(payload.volume);
  const volRatioRaw = Number(payload.volRatio);
  const chg30mOverride = Number(payload.chg30mPct);

  // If TradingView sends chg30mPct explicitly on the first tick before 30m history builds locally, seed a baseline tick!
  const existing = getTicksForAsset(def.id, nowMs);
  if (Number.isFinite(chg30mOverride) && Math.abs(chg30mOverride) > 0 && existing.length === 0) {
    const impliedPrev = price / (1 + chg30mOverride / 100);
    if (Number.isFinite(impliedPrev) && impliedPrev > 0) {
      const baseTick: ShockAssetTick = {
        assetId: def.id,
        tsMs: nowMs - 30 * 60_000,
        price: impliedPrev,
        volume: null,
        volRatio: 1.0,
        source: 'TV_LIVE',
        feedLagSec: 0,
      };
      appendTickToMemory(baseTick);
      if (!process.env.NODE_TEST_CONTEXT) getPremarketShockDb().insertTicks([baseTick]);
    }
  }

  const tick: ShockAssetTick = {
    assetId: def.id,
    tsMs: nowMs,
    price,
    volume: Number.isFinite(volRaw) && volRaw >= 0 ? volRaw : null,
    volRatio: Number.isFinite(volRatioRaw) && volRatioRaw > 0 ? volRatioRaw : null,
    source: 'TV_LIVE',
    feedLagSec: 0,
  };
  appendTickToMemory(tick);
  if (!process.env.NODE_TEST_CONTEXT) {
    getPremarketShockDb().insertTicks([tick]);
  }

  const snap = buildCurrentSnapshot(nowMs);
  cachedSnap = { tsMs: nowMs, data: snap };
  persistAndAlertShocks(snap, nowMs);
  const assetSnap = snap.assets.find((a) => a.id === def.id);
  return {
    ok: true,
    assetId: def.id,
    price,
    isActiveShock: Boolean(assetSnap?.isActiveShock),
    clustersTriggered: snap.clusters.map((c) => c.clusterId),
  };
}

export function getPremarketShockHistory(limit = 50): { ok: true; events: ShockEventRecord[] } {
  if (process.env.NODE_TEST_CONTEXT) return { ok: true, events: [] };
  return { ok: true, events: getPremarketShockDb().listEvents(limit) };
}

export function startPremarketShockScheduler(): void {
  if (schedulerTimer || process.env.NODE_TEST_CONTEXT) return;
  // Initial non-blocking warmup poll 4s after boot
  setTimeout(() => void pollPremarketAssets().catch(() => {}), 4000);

  schedulerTimer = setInterval(() => {
    const win = classifyShockWindow(Date.now());
    const minIntervalMs = win.alertsActive ? 2 * 60_000 : 5 * 60_000;
    if (Date.now() - lastPollMs >= minIntervalMs) {
      void pollPremarketAssets().catch(() => {});
    }
  }, 60_000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  console.log('[PremarketShock] 2-min pre-market / 5-min live Commodity, Metal & FX Shock Radar active');
}
