import type { MarketDataset } from '../../src/types/market.ts';
import { runSuite5BatchScan } from '../routes/suite5Routes.ts';
import {
  emitAlert,
  evaluateServerAlertRules,
  getAlertFeed,
} from './alertHubService.ts';
import { getOrchestratorStatus } from './algoOrchestrator.ts';
import { getApexDeskSnapshot } from './apexDeskService.ts';
import { fyersWebSocketManager } from './fyersWebSocketService.ts';
import { scanIvAndVrp } from './ivScannerService.ts';
import { getExpiryAlphaPaperLedger } from './niftyExpiryAlphaService.ts';
import { getOrb15mSleeveStatus } from './orb15m5StarSleeveService.ts';
import { upstoxWebSocketManager } from './upstoxWebSocketService.ts';

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let lastScanSlotKey: string | null = null;
let scanInFlight = false;
let lastScanAtIso: string | null = null;
let lastScanSummary: {
  macdAlerts: number;
  thetaAlerts: number;
  edgeOrbAlerts: number;
  rulesTriggered: number;
  elapsedMs: number;
} | null = null;

// Track Broker WS disconnects across 60s ticks
const wsState = {
  upstoxEverConnected: false,
  upstoxDownSinceMs: null as number | null,
  upstoxAlertedDown: false,
  fyersEverConnected: false,
  fyersDownSinceMs: null as number | null,
  fyersAlertedDown: false,
};

let datasetGetter: () => MarketDataset | null = () => null;

function getIstParts(nowMs = Date.now()) {
  const ist = new Date(nowMs + 5.5 * 3600_000);
  return {
    dateKey: ist.toISOString().slice(0, 10),
    dow: ist.getUTCDay(), // 0=Sun, 6=Sat
    hh: ist.getUTCHours(),
    mm: ist.getUTCMinutes(),
    ss: ist.getUTCSeconds(),
    hhmm: ist.getUTCHours() * 100 + ist.getUTCMinutes(),
  };
}

function checkBrokerWsWatchdog(): void {
  const parts = getIstParts();
  if (parts.dow === 0 || parts.dow === 6 || parts.hhmm < 915 || parts.hhmm > 1530) {
    return;
  }
  const now = Date.now();
  const checkOne = (
    name: 'Upstox' | 'Fyers',
    connected: boolean,
    everKey: 'upstoxEverConnected' | 'fyersEverConnected',
    downKey: 'upstoxDownSinceMs' | 'fyersDownSinceMs',
    alertedKey: 'upstoxAlertedDown' | 'fyersAlertedDown',
  ) => {
    if (connected) {
      wsState[everKey] = true;
      if (wsState[alertedKey]) {
        emitAlert({
          section: 'SYSTEM_HEALTH',
          severity: 'INFO',
          title: `✅ ${name} Live Feed Reconnected`,
          body: `${name} WebSocket streaming resumed during NSE hours.`,
          dedupeKey: `ws-up:${name}`,
          cooldownMs: 2 * 60_000,
        });
      }
      wsState[downKey] = null;
      wsState[alertedKey] = false;
      return;
    }

    if (!wsState[everKey]) return; // Only alert when a previously live feed drops
    if (wsState[downKey] === null) {
      wsState[downKey] = now;
      return;
    }
    const downMs = now - wsState[downKey]!;
    if (downMs >= 2 * 60_000 && !wsState[alertedKey]) {
      wsState[alertedKey] = true;
      emitAlert({
        section: 'SYSTEM_HEALTH',
        severity: 'CRITICAL',
        title: `🚨 ${name} Live WebSocket Disconnected`,
        body: `${name} feed has been offline for ${Math.round(downMs / 60_000)}m during active NSE market hours. Check broker token or network.`,
        dedupeKey: `ws-down:${name}`,
        cooldownMs: 10 * 60_000,
      });
    }
  };

  const upx = upstoxWebSocketManager.getStatus();
  const fyr = fyersWebSocketManager.getStatus();
  checkOne('Upstox', Boolean(upx.connected), 'upstoxEverConnected', 'upstoxDownSinceMs', 'upstoxAlertedDown');
  checkOne('Fyers', Boolean(fyr.connected), 'fyersEverConnected', 'fyersDownSinceMs', 'fyersAlertedDown');
}

export async function runAlertScanNow(): Promise<{
  ok: true;
  elapsedMs: number;
  macdAlerts: number;
  thetaAlerts: number;
  edgeOrbAlerts: number;
  rulesTriggered: number;
  scannedAtIso: string;
  skipped?: boolean;
}> {
  if (scanInFlight) {
    return {
      ok: true,
      elapsedMs: 0,
      macdAlerts: 0,
      thetaAlerts: 0,
      edgeOrbAlerts: 0,
      rulesTriggered: 0,
      scannedAtIso: lastScanAtIso ?? new Date().toISOString(),
      skipped: true,
    };
  }
  scanInFlight = true;
  const t0 = Date.now();
  const parts = getIstParts();
  let macdAlerts = 0;
  let thetaAlerts = 0;
  let edgeOrbAlerts = 0;
  let rulesTriggered = 0;

  try {
    // 1. MACD Suite 5 (7-TF, zero broker API calls — local SQLite warehouse)
    let macdRows: Array<{ symbol: string; score: number; cascade: number }> = [];
    try {
      const s5 = await runSuite5BatchScan('NIFTY50', false);
      macdRows = s5.rows.map((r) => ({ symbol: r.symbol, score: r.score, cascade: r.cascade }));
      const extreme = s5.rows.filter((r) => Math.abs(r.score) >= 22 && r.cascade >= 5).slice(0, 6);
      for (const r of extreme) {
        const dir = r.score >= 0 ? 'BULLISH' : 'BEARISH';
        const out = emitAlert({
          section: 'MACD_SUITE5',
          severity: 'SIGNAL',
          title: `📊 MACD 5 ${dir}: ${r.symbol} (${r.score >= 0 ? '+' : ''}${r.score}/${r.maxScore})`,
          body: `Cascade ${r.cascade}/7 · Avg SQ ${r.avgSQ.toFixed(1)}/10 · Signal ${r.activeSignal} · Regime ${r.regime} · Spot ₹${r.spotPrice}`,
          ticker: r.symbol,
          dedupeKey: `s5:${r.symbol}:${dir}`,
          cooldownMs: 60 * 60_000,
        });
        if (out.emitted) macdAlerts += 1;
      }
    } catch (err) {
      console.warn('[AlertMonitor] Suite 5 scan warning:', err instanceof Error ? err.message : String(err));
    }

    // 2. Theta Desk (IVP >= 80 & VRP >= +15%, zero broker API calls)
    let thetaRows: Array<{ ticker: string; ivpPct: number; vrpPct: number; verdict: string }> = [];
    try {
      const iv = scanIvAndVrp({ minObs: 5 });
      thetaRows = iv.rows.map((r) => ({
        ticker: r.ticker,
        ivpPct: r.brokerIvpReady && r.brokerIvpPct != null ? r.brokerIvpPct : r.ivpPct,
        vrpPct: r.brokerIvpReady && r.brokerVrpPct != null ? r.brokerVrpPct : r.vrpPct,
        verdict: r.verdict,
      }));
      const highEdge = thetaRows
        .filter((r) => r.ivpPct >= 80 && r.vrpPct >= 15)
        .sort((a, b) => b.vrpPct - a.vrpPct)
        .slice(0, 5);
      for (const r of highEdge) {
        const out = emitAlert({
          section: 'THETA_DESK',
          severity: 'SIGNAL',
          title: `Θ Theta Edge: ${r.ticker} (IVP ${r.ivpPct.toFixed(0)}% · VRP +${r.vrpPct.toFixed(1)}%)`,
          body: `Verdict: ${r.verdict} · High implied volatility premium favorable for defined-risk short spreads.`,
          ticker: r.ticker,
          dedupeKey: `theta:${r.ticker}`,
          cooldownMs: 120 * 60_000,
        });
        if (out.emitted) thetaAlerts += 1;
      }
    } catch (err) {
      console.warn('[AlertMonitor] Theta scan warning:', err instanceof Error ? err.message : String(err));
    }

    // 3. Edge Desk A+++ / ORB✓ Surges (zero broker API calls — local SQLite lifecycle DB)
    let orbSetups: Array<{ ticker: string; stars: number; side: string; altronConfluence: boolean }> = [];
    try {
      const desk = getApexDeskSnapshot({ status: 'OPEN', limit: 200 });
      orbSetups = desk.setups.map((s) => ({
        ticker: s.ticker,
        stars: s.stars,
        side: s.side,
        altronConfluence: Boolean(s.altronConfluence),
      }));
      const todaySetups = desk.setups.filter(
        (s) =>
          s.entryDateIst === parts.dateKey &&
          s.altronConfluence &&
          (s.convictionTier === 'DOUBLE_ALIGNED_PLUS' || s.isCrownJewel || s.stars >= 6),
      );
      if (todaySetups.length > 0) {
        const top = todaySetups.slice(0, 5);
        for (const s of top) {
          const out = emitAlert({
            section: 'EDGE_DESK_ORB',
            severity: 'SIGNAL',
            title: `⚡ ORB✓ Surge: ${s.ticker} ${s.side} (${s.stars}★ · ${s.timeframe})`,
            body: `Grade ${s.apexGrade} · Sizing ${s.sizingMultiplier} · Spot ₹${s.currentSpotPrice} · Tier ${s.convictionTier}${s.entryOptionPrice ? ` · Opt ₹${s.entryOptionPrice}` : ''}`,
            ticker: s.ticker,
            dedupeKey: `edge-orb:${s.id}`,
            cooldownMs: 30 * 60_000,
          });
          if (out.emitted) edgeOrbAlerts += 1;
        }
      }
    } catch (err) {
      console.warn('[AlertMonitor] Edge Desk ORB scan warning:', err instanceof Error ? err.message : String(err));
    }

    // 4. Server-Side Custom Alert Rules & Portfolio Drawdown
    try {
      const dataset = datasetGetter();
      const pricesByTicker: Record<string, number> = {};
      if (dataset?.stocks) {
        for (const st of dataset.stocks) {
          if (st.ticker && Number.isFinite(st.cmp)) {
            pricesByTicker[st.ticker.toUpperCase()] = st.cmp;
          }
        }
      }
      const orch = getOrchestratorStatus();
      rulesTriggered = evaluateServerAlertRules({
        pricesByTicker,
        orbSetups,
        macdRows,
        thetaRows,
        dailyLossPct: orch.dailyRealizedPnlPct,
      });
    } catch (err) {
      console.warn('[AlertMonitor] Custom rules eval warning:', err instanceof Error ? err.message : String(err));
    }

    const elapsedMs = Date.now() - t0;
    lastScanAtIso = new Date().toISOString();
    lastScanSummary = { macdAlerts, thetaAlerts, edgeOrbAlerts, rulesTriggered, elapsedMs };
    return {
      ok: true,
      elapsedMs,
      macdAlerts,
      thetaAlerts,
      edgeOrbAlerts,
      rulesTriggered,
      scannedAtIso: lastScanAtIso,
    };
  } finally {
    scanInFlight = false;
  }
}

export function getAlertSystemSnapshot() {
  const feed = getAlertFeed({ limit: 1 });
  const orch = getOrchestratorStatus();
  const sleeve = getOrb15mSleeveStatus();
  const expiry = getExpiryAlphaPaperLedger();
  const upx = upstoxWebSocketManager.getStatus();
  const fyr = fyersWebSocketManager.getStatus();

  return {
    serverTimeIso: new Date().toISOString(),
    lastScanAtIso,
    lastScanSummary,
    unreadCount: feed.unreadCount,
    criticalUnread: feed.criticalUnread,
    rulesCount: feed.rulesCount,
    quietHours: feed.quietHours,
    countsTodayBySection: feed.countsTodayBySection,
    autopilots: {
      primary: {
        label: 'Primary Auto-Pilot (A+++)',
        mode: orch.config.mode,
        killSwitchActive: orch.killSwitchActive,
        openPositions: orch.openPositionsCount,
        dailyRealizedPnlPct: orch.dailyRealizedPnlPct,
        lastTickAtIso: orch.lastTickAtIso,
        lastBarKey: orch.lastBarKey,
        todayAlerts: feed.countsTodayBySection.AUTOPILOT_PRIMARY ?? 0,
      },
      orbSleeve: {
        label: '15m ORB 5★+ Sleeve',
        mode: sleeve.config.enabled ? 'PAPER' : 'OFF',
        openPositions: sleeve.openPositions.length,
        closedCount: sleeve.stats.closedCount,
        lastTickAtIso: sleeve.lastTickAtIso,
        lastBarKey: sleeve.lastBarKey,
        todayAlerts: feed.countsTodayBySection.AUTOPILOT_ORB_SLEEVE ?? 0,
      },
      expiryAlpha: {
        label: 'NIFTY Expiry Alpha v6',
        mode: 'PAPER',
        openPositions: expiry.openCount,
        closedCount: expiry.closedCount,
        netEquivPts: expiry.netEquivPts,
        winRatePct: expiry.winRatePct,
        todayAlerts: feed.countsTodayBySection.AUTOPILOT_EXPIRY_ALPHA ?? 0,
      },
    },
    brokerWs: {
      upstox: {
        connected: Boolean(upx.connected),
        lastTickAtMs: upx.lastTickAtMs ?? null,
      },
      fyers: {
        connected: Boolean(fyr.connected),
        lastTickAtMs: fyr.lastTickAtMs ?? null,
      },
    },
  };
}

export function startAlertMonitorScheduler(getDataset: () => MarketDataset | null): void {
  if (monitorTimer || process.env.NODE_TEST_CONTEXT) return;
  datasetGetter = getDataset;

  // Run one initial local scan 15s after boot so feeds populate naturally without delaying startup
  const bootTimer = setTimeout(() => {
    void runAlertScanNow();
  }, 15_000);
  bootTimer.unref?.();

  monitorTimer = setInterval(() => {
    checkBrokerWsWatchdog();

    const p = getIstParts();
    if (p.dow === 0 || p.dow === 6) return;
    if (p.hhmm < 915 || p.hhmm > 1535) return;

    // Scheduled 15m scans at :01, :16, :31, :46 (right after Auto-Pilot bar-close sync)
    if (p.mm % 15 === 1) {
      const slotKey = `${p.dateKey}:${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`;
      if (lastScanSlotKey !== slotKey) {
        lastScanSlotKey = slotKey;
        void runAlertScanNow();
      }
    }
  }, 60_000);
  monitorTimer.unref?.();
}
