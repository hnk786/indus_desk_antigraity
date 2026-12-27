import type { MarketDataset } from '../../src/types/market.ts';
import type { TelegramBotConfig, TelegramClientPrefs } from '../../src/types/telegram.ts';
import { getApexDeskSnapshot } from './apexDeskService.ts';
import { getStockVerdict } from '../engines/confluenceVerdictEngine.ts';
import { getCalmZoneSnapshot } from '../engines/calmZoneEngine.ts';
import { getBuiltUpCycleSnapshot } from '../engines/builtUpCycleEngine.ts';
import { getIndexContributionAndAdSnapshot } from '../engines/indexContributionEngine.ts';
import { getMcxFnoDeskSnapshot } from '../engines/mcxFnoEngine.ts';
import {
  fetchRupeevestManagerFlows,
  getCachedRupeevestStockMfMap,
} from './rupeevestService.ts';
import {
  escapeTgHtml,
  formatInrCompact,
  formatPriceInr,
  formatSignedPctStr,
} from './telegramIntelligenceService.ts';

export const DEFAULT_CLIENT_PREFS: TelegramClientPrefs = {
  briefs: true,
  fnoSignals: true,
  aplusAlerts: true,
  marketPulse: true,
  digestOnly: false,
};

export interface ParsedBotCommand {
  command: string;
  args: string[];
  rawArgs: string;
  isLegacyAlias?: boolean;
}

/**
 * Pure command parser supporting bot @username suffixes, the 7 new desk
 * commands, /prefs, and backwards-compatible /scan altron | /scan gfs aliases.
 */
export function parseBotCommand(text: string): ParsedBotCommand | null {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('/')) return null;
  const parts = trimmed.split(/\s+/);
  const rawCmd = parts[0].split('@')[0].toLowerCase();
  const args = parts.slice(1);
  const rawArgs = args.join(' ').trim();

  if (rawCmd === '/scan') {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'altron' || sub === 'gfs') {
      return { command: '/scan', args, rawArgs, isLegacyAlias: true };
    }
  }
  return { command: rawCmd, args, rawArgs };
}

/**
 * Strips owner-only INR account risk / lot quantity / capital allocation lines
 * from Auto-Pilot alerts before sending to paying clients, and appends the disclaimer.
 */
export function formatClientSafeAutoPilotAlert(rawText: string, disclaimerText = ''): string {
  const lines = String(rawText || '').split(/\r?\n/);
  const filtered: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      filtered.push('');
      continue;
    }
    // Drop lines containing private account sizing, INR rupee risk/capital/PnL, or internal hints
    if (
      /(\baccount\s*risk\b|\bmax\s*daily\s*loss\b|\bcapital\s*(req|required|alloc|used)\b|\blive\s*equity\b|\bportfolio\s*heat\b|\bpaper\s*balance\b)/i.test(
        trimmed
      )
    ) {
      continue;
    }
    if (/(?:qty|quantity|lots?)\s*[:=]/i.test(trimmed) && /₹/.test(trimmed)) {
      continue;
    }
    // Strip trailing inline " | Risk: ₹..." or " · Risk ₹..." segments
    let sanitized = trimmed
      .replace(/\s*[|·•-]\s*(?:Account\s+)?Risk(?:\s*[:=]\s*)?₹[\d,.\s]+(?:[A-Za-z]+)?/gi, '')
      .replace(/\s*[|·•-]\s*(?:Net\s+)?P&?L\s*[:=]?\s*[+-]?₹[\d,.\s]+(?:[A-Za-z]+)?/gi, '')
      .replace(/\s*[|·•-]\s*(?:Cap|Capital)\s*[:=]?\s*₹[\d,.\s]+(?:[A-Za-z]+)?/gi, '')
      .replace(/₹[\d,]+(?:\.\d+)?\s*(?:Cr|L|Lakhs?|K)?\s*(?:risk|capital|equity)/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (/^Net\s*P&L\s*[:=]/i.test(sanitized)) continue;
    if (/^Qty\s*[:=]/i.test(sanitized) && !/%/.test(sanitized)) continue;

    // Remove remaining bare ₹ figures on "Risk:" or "Size:" lines
    if (/^(?:Risk|Size|Account|Balance|Equity)\b/i.test(sanitized) && /₹/.test(sanitized)) {
      continue;
    }

    filtered.push(sanitized);
  }

  const collapsed = filtered
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const safeDisclaimer = disclaimerText.trim();
  if (!safeDisclaimer) return collapsed;
  return `${collapsed}\n\n<i>${escapeTgHtml(safeDisclaimer)}</i>`;
}

/**
 * Pure additive config merger guaranteeing existing clients, inviteCodes,
 * ownerChatIds, clientChannelIds, and dispatchedTradeKeys are never wiped.
 */
export function mergeTelegramConfigAdditive(
  def: TelegramBotConfig,
  parsed: Partial<TelegramBotConfig>
): TelegramBotConfig {
  return {
    ...def,
    ...parsed,
    riskProfile: { ...def.riskProfile, ...(parsed.riskProfile ?? {}) },
    clientFeatures: {
      ...def.clientFeatures,
      ...(parsed.clientFeatures ?? {}),
      broadcastAutoPilotToClients:
        parsed.clientFeatures?.broadcastAutoPilotToClients ??
        def.clientFeatures.broadcastAutoPilotToClients ??
        false,
      autoPilotClientDelaySec:
        typeof parsed.clientFeatures?.autoPilotClientDelaySec === 'number'
          ? parsed.clientFeatures.autoPilotClientDelaySec
          : def.clientFeatures.autoPilotClientDelaySec ?? 0,
      allowedCommands: {
        ...def.clientFeatures.allowedCommands,
        ...(parsed.clientFeatures?.allowedCommands ?? {}),
        aplus: parsed.clientFeatures?.allowedCommands?.aplus ?? true,
        verdict: parsed.clientFeatures?.allowedCommands?.verdict ?? true,
        calm: parsed.clientFeatures?.allowedCommands?.calm ?? true,
        cycle: parsed.clientFeatures?.allowedCommands?.cycle ?? true,
        contrib: parsed.clientFeatures?.allowedCommands?.contrib ?? true,
        mcx: parsed.clientFeatures?.allowedCommands?.mcx ?? true,
        mf: parsed.clientFeatures?.allowedCommands?.mf ?? true,
      },
    },
    schedule: {
      ...def.schedule,
      ...(parsed.schedule ?? {}),
      eventAlerts: {
        ...def.schedule.eventAlerts,
        ...(parsed.schedule?.eventAlerts ?? {}),
      },
    },
    ownerChatIds: Array.from(
      new Set([
        ...def.ownerChatIds,
        ...(Array.isArray(parsed.ownerChatIds) ? parsed.ownerChatIds.map(String) : []),
      ])
    ),
    clientChannelIds: Array.from(
      new Set([
        ...def.clientChannelIds,
        ...(Array.isArray(parsed.clientChannelIds) ? parsed.clientChannelIds.map(String) : []),
      ])
    ),
    ownerEnabledStrategyIds: Array.isArray(parsed.ownerEnabledStrategyIds)
      ? parsed.ownerEnabledStrategyIds
      : def.ownerEnabledStrategyIds,
    clients: Array.isArray(parsed.clients) ? parsed.clients : def.clients,
    inviteCodes: Array.isArray(parsed.inviteCodes) ? parsed.inviteCodes : def.inviteCodes,
    strategyOverrides: parsed.strategyOverrides ?? def.strategyOverrides,
    dispatchedTradeKeys: Array.isArray(parsed.dispatchedTradeKeys)
      ? parsed.dispatchedTradeKeys
      : def.dispatchedTradeKeys,
    tradeMessageIds:
      parsed.tradeMessageIds && typeof parsed.tradeMessageIds === 'object'
        ? parsed.tradeMessageIds
        : def.tradeMessageIds,
  };
}

export function buildAplusReply(filterRaw = ''): string {
  const f = filterRaw.trim().toLowerCase();
  const snap = getApexDeskSnapshot({ limit: 40 });
  const setups = (snap.setups ?? []).filter((s) => {
    if (f === '15m') return String(s.timeframe || '').toLowerCase() === '15m';
    if (f === '1h') return String(s.timeframe || '').toLowerCase() === '1h';
    if (f === 'fut' || f === 'futures') return typeof s.futCurrPct === 'number' || Boolean(s.futures);
    return true;
  });

  const crown = setups.filter((s) => s.isCrownJewel);
  const pool = (crown.length > 0 ? crown : setups).slice(0, 8);
  const modeLabel =
    f === '15m' ? '15m Intraday' : f === '1h' ? '1H Swing' : f === 'fut' || f === 'futures' ? 'Futures' : 'All';
  const regimeLabel = snap.summary.latestRegime?.label || '--';

  const header = [
    `👑 <b>A+++ &amp; Today's Edge (${escapeTgHtml(modeLabel)})</b>`,
    `• Total: <b>${snap.summary.totalSetups}</b> · A++: <b>${snap.summary.apexPpCount ?? 0}</b> · A+++ Crown: <b>${snap.summary.crownJewelCount ?? 0}</b> (Ultra: ${snap.summary.crownJewelUltraCount ?? 0})`,
    `• Latest: <b>${escapeTgHtml(snap.summary.latestEntryDateIst || '--')} ${escapeTgHtml(snap.summary.latestEntryTimeIst || '')}</b> · Regime: <b>${escapeTgHtml(regimeLabel)}</b>`,
  ];

  if (pool.length === 0) {
    return [
      ...header,
      ``,
      `No matching setups in the current snapshot. Try <code>/aplus</code>, <code>/aplus 15m</code>, <code>/aplus 1h</code>, or <code>/aplus fut</code>.`,
    ].join('\n');
  }

  const lines = pool.map((s) => {
    const badge = s.isCrownJewelUltra ? '💎' : s.isCrownJewel ? '👑' : s.apexGrade === 'A++' ? '🔥' : '•';
    const side = s.side === 'LONG' ? 'LONG' : 'SHORT';
    const optPct =
      typeof s.optionCurrentGainPct === 'number' && Number.isFinite(s.optionCurrentGainPct)
        ? `Opt ${formatSignedPctStr(s.optionCurrentGainPct)}`
        : null;
    const futPct =
      typeof s.futCurrPct === 'number' && Number.isFinite(s.futCurrPct)
        ? `Fut ${formatSignedPctStr(s.futCurrPct)}`
        : null;
    const perf = [optPct, futPct].filter(Boolean).join(' · ') || 'Tracking';
    const sz = s.sizingMultiplier ? `${s.sizingMultiplier}` : '';
    const grade = s.apexGrade ? `${s.apexGrade}` : '';
    return `${badge} <b>${escapeTgHtml(s.ticker)}</b> · ${side} ${escapeTgHtml(s.timeframe || '')} ${escapeTgHtml(grade)} ${escapeTgHtml(sz)}\n   ${escapeTgHtml(perf)}`;
  });

  return [
    ...header,
    ``,
    ...lines,
    ``,
    `<i>Tip: Tap or send <code>/verdict TICKER</code> for 7-row traffic-light audit.</i>`,
  ].join('\n');
}

export function buildVerdictReply(tickerRaw: string): string {
  const ticker = tickerRaw.trim().toUpperCase();
  if (!ticker) {
    return 'Usage: <code>/verdict TICKER</code>\nExample: <code>/verdict RELIANCE</code>';
  }
  const v = getStockVerdict(ticker);
  if (!v) {
    return `⚠️ No local warehouse verdict found for <b>${escapeTgHtml(ticker)}</b>.`;
  }
  const toneEmoji = v.overallTone === 'BULLISH' ? '🟢' : v.overallTone === 'BEARISH' ? '🔴' : '🟡';
  const rows = v.checks.map((c) => {
    const icon = c.tone === 'GREEN' ? '🟢' : c.tone === 'RED' ? '🔴' : '🟡';
    return `${icon} <b>${escapeTgHtml(c.label)}:</b> ${escapeTgHtml(c.value)}`;
  });

  return [
    `${toneEmoji} <b>7-Row Stock Verdict — ${escapeTgHtml(v.ticker)}</b>`,
    `• Close: <b>${formatPriceInr(v.close)}</b> · Stage: <b>${escapeTgHtml(v.stage || '--')}</b> · RS: <b>${v.rsRating}</b>`,
    `• Overall Tone: <b>${v.overallTone}</b>${v.asOfDateIst ? ` (${escapeTgHtml(v.asOfDateIst)})` : ''}`,
    ``,
    ...rows,
  ].join('\n');
}

export function buildCalmZoneReply(): string {
  const snap = getCalmZoneSnapshot();
  const top = (snap.top5?.length ? snap.top5 : snap.rows).slice(0, 6);
  if (top.length === 0) {
    return '🛡️ <b>Calm Zone</b> — No F&O candidates available in local warehouse yet.';
  }
  const lines = top.map((r, idx) => {
    const earnTag = r.resultsTiming === 'BEFORE_EXPIRY' ? ' ⚠️Earn' : '';
    const banTag = r.isFnoBanned ? ' 🚫Ban' : '';
    const ivRv = typeof r.ivToRvRatio === 'number' ? `IV/RV ${r.ivToRvRatio.toFixed(2)}` : `RV60 ${r.rv60Pct.toFixed(0)}%`;
    return `${idx + 1}. <b>${escapeTgHtml(r.ticker)}</b> — Score <b>${r.calmScore}/100</b> · In-Range ${r.inRangePct.toFixed(0)}% · ${ivRv}${earnTag}${banTag}`;
  });
  return [
    `🛡️ <b>Option-Seller Calm Zone</b>${snap.activeExpiryIst ? ` (Exp ${escapeTgHtml(snap.activeExpiryIst)})` : ''}`,
    `<i>Evaluated ${snap.totalEvaluated} F&O names locally (0 API cost)</i>`,
    ``,
    ...lines,
  ].join('\n');
}

export function buildBuiltUpCycleReply(): string {
  const snap = getBuiltUpCycleSnapshot({ windowDays: 10 });
  const rows = (snap.rows ?? []).slice(0, 8);
  if (rows.length === 0) {
    return '🔄 <b>Built-Up Cycle</b> — Futures warehouse has no cycle series yet.';
  }
  const lines = rows.map((r) => {
    const rAny = r as unknown as {
      ticker?: string;
      latestTag?: string;
      currentCode?: string;
      strengthScore?: number;
      flipCount?: number;
      oiChgPct?: number | null;
      pattern?: string;
    };
    const tag = rAny.currentCode || rAny.latestTag || rAny.pattern || '--';
    const score = typeof rAny.strengthScore === 'number' ? `${rAny.strengthScore}` : '--';
    const flip = typeof rAny.flipCount === 'number' && rAny.flipCount > 0 ? ` · ${rAny.flipCount} flip(s)` : '';
    return `• <b>${escapeTgHtml(String(rAny.ticker || '--'))}</b> — <b>${escapeTgHtml(String(tag))}</b> (Str ${score}${flip})`;
  });
  return [
    `🔄 <b>10D Futures Built-Up Cycle</b>`,
    `<i>Showing top ${rows.length} names from futures_warehouse.db</i>`,
    ``,
    ...lines,
  ].join('\n');
}

export function buildIndexContribReply(): string {
  const snap = getIndexContributionAndAdSnapshot();
  const leaders = snap.rows.slice(0, 4);
  const draggers = snap.rows.slice(-4).reverse();
  const fmtRow = (r: { ticker: string; points: number; chgPct: number }) =>
    `• <b>${escapeTgHtml(r.ticker)}</b>: ${r.points >= 0 ? '+' : ''}${r.points.toFixed(1)} pts (${formatSignedPctStr(r.chgPct)})`;
  const ad = snap.advanceDecline;
  return [
    `📊 <b>NIFTY Index Contribution &amp; A/D</b>${snap.latestDateIst ? ` (${escapeTgHtml(snap.latestDateIst)})` : ''}`,
    `• Level: <b>${snap.niftyLevel.toLocaleString('en-IN')}</b> · Net: <b>${snap.totalPoints >= 0 ? '+' : ''}${snap.totalPoints.toFixed(1)} pts</b>`,
    `• Pull Up: <b>+${snap.pullingUp.toFixed(1)}</b> (${snap.upCount}) · Drag: <b>${snap.draggingDown.toFixed(1)}</b> (${snap.downCount})`,
    `• Excl Top 3: <b>${snap.whatIfExclTop3 >= 0 ? '+' : ''}${snap.whatIfExclTop3.toFixed(1)} pts</b> · 5D A/D Avg: <b>${ad.adAvg5d}</b> (${ad.divergence})`,
    ``,
    `<b>Top Contributors</b>`,
    ...(leaders.length ? leaders.map(fmtRow) : ['• No intraday bars']),
    ``,
    `<b>Top Draggers</b>`,
    ...(draggers.length ? draggers.map(fmtRow) : ['• No intraday bars']),
  ].join('\n');
}

export function buildMcxReply(symbolRaw = ''): string {
  const sym = symbolRaw.trim().toUpperCase();
  const snap = getMcxFnoDeskSnapshot();
  const list = sym
    ? snap.contracts.filter(
        (c) =>
          c.symbol.toUpperCase().includes(sym) ||
          c.name.toUpperCase().includes(sym)
      )
    : snap.contracts.slice(0, 8);
  if (list.length === 0) {
    return `⚠️ No MCX contract matched <b>${escapeTgHtml(sym)}</b>. Try <code>/mcx GOLD</code>, <code>/mcx CRUDE</code>, or <code>/mcx</code>.`;
  }
  const lines = list.map((c) => {
    const px = c.estMcxParityPx !== null ? `₹${c.estMcxParityPx.toLocaleString('en-IN')}` : '--';
    const margin = c.estMarginInr !== null ? formatInrCompact(c.estMarginInr) : '--';
    const chg = typeof c.globalChg1dPct === 'number' ? ` (${formatSignedPctStr(c.globalChg1dPct)})` : '';
    return `• <b>${escapeTgHtml(c.symbol)}</b> — ${px}${chg}\n   Lot: ${c.lotSize} ${escapeTgHtml(c.unitLabel)} · Est Margin ${margin}`;
  });
  return [
    `🛢️ <b>MCX F&amp;O Desk Parity</b> (USD/INR ${snap.usdInrAssumption.toFixed(2)})`,
    ``,
    ...lines,
  ].join('\n');
}

export async function buildMfReply(argRaw: string, dataset: MarketDataset): Promise<string> {
  const arg = argRaw.trim().toUpperCase();
  if (!arg || arg === 'FLOWS') {
    const flows = await fetchRupeevestManagerFlows().catch(() => null);
    if (!flows) {
      return '💼 <b>MF Manager Flows</b> — Data not hydrated yet. Try <code>/mf RELIANCE</code> for stock ownership.';
    }
    const buys = (flows.attracting ?? []).slice(0, 5);
    const sells = (flows.sellingPressure ?? []).slice(0, 5);
    const fmt = (r: { ticker?: string | null; name?: string | null; netValueCr?: number; estChangeCr?: number; approxValueCr?: number }) => {
      const sym = r.ticker || r.name || '--';
      const val =
        typeof r.netValueCr === 'number'
          ? r.netValueCr
          : typeof r.estChangeCr === 'number'
          ? r.estChangeCr
          : r.approxValueCr ?? 0;
      return `• <b>${escapeTgHtml(sym)}</b>: ${formatInrCompact(val * 1e7)}`;
    };
    return [
      `💼 <b>MF Manager Flows</b>${flows.monthLabel ? ` (${escapeTgHtml(flows.monthLabel)})` : ''}`,
      ``,
      `<b>Top Institutional Buys</b>`,
      ...(buys.length ? buys.map(fmt) : ['• None']),
      ``,
      `<b>Top Institutional Sells</b>`,
      ...(sells.length ? sells.map(fmt) : ['• None']),
    ].join('\n');
  }

  const dsMap = dataset.stockMfOwnership ?? {};
  const cacheMap = getCachedRupeevestStockMfMap();
  const entry = dsMap[arg] ?? cacheMap[arg];
  if (!entry) {
    return `⚠️ No Mutual Fund ownership record cached for <b>${escapeTgHtml(arg)}</b>. Try <code>/mf flows</code>.`;
  }
  const e = entry as unknown as {
    asOfDate?: string;
    totalSchemesHolding?: number;
    totalSharesHeld?: number;
    totalValueCr?: number;
    momChangePct?: number;
    topHolders?: Array<{ schemeName?: string; pctAum?: number; changeShares?: number }>;
  };
  const holders = (e.topHolders ?? []).slice(0, 5);
  return [
    `💼 <b>MF Ownership — ${escapeTgHtml(arg)}</b>${e.asOfDate ? ` (${escapeTgHtml(e.asOfDate)})` : ''}`,
    `• Schemes Holding: <b>${e.totalSchemesHolding ?? '--'}</b>`,
    ...(typeof e.totalValueCr === 'number' ? [`• Est Value: <b>${formatInrCompact(e.totalValueCr * 1e7)}</b>`] : []),
    ...(holders.length
      ? [
          ``,
          `<b>Top Fund Holders</b>`,
          ...holders.map(
            (h) =>
              `• ${escapeTgHtml((h.schemeName || 'Fund').slice(0, 38))}${typeof h.pctAum === 'number' ? ` (${h.pctAum.toFixed(2)}%)` : ''}`
          ),
        ]
      : []),
  ].join('\n');
}
