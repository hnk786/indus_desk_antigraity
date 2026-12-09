import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, SlidersHorizontal } from 'lucide-react';
import type {
  AltronHudSnapshot,
  AltronParams,
  AltronTrendVal,
} from '../../../server/engines/altronEngine';
import type {
  ChartInterval,
  SectorIndexIntradayResponse,
  SectorIndexIntradayTile,
  StockRecord,
} from '../../types/market';

export const ALTRON_WATCHLIST_SCANNER_ID = '__altron_5star_orb';

interface AltronHudOverlayProps {
  symbol: string;
  interval: ChartInterval;
  hud: AltronHudSnapshot | null;
  params: AltronParams;
  stock: StockRecord | null;
  isLoadingMtf: boolean;
  isMultichart?: boolean;
  onOpenSettings?: () => void;
  onSwitchTo15m?: () => void;
}

function trendLabel(v: AltronTrendVal | null | undefined): string {
  if (v === 1) return '▲ Bull';
  if (v === -1) return '▼ Bear';
  if (v === 0) return '◆ Flat';
  return '—';
}

function trendBadgeClass(v: AltronTrendVal | null | undefined): string {
  if (v === 1) return 'bg-emerald-600 text-white';
  if (v === -1) return 'bg-red-600 text-white';
  return 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';
}

function trendCompactIcon(v: AltronTrendVal | null | undefined): {
  glyph: string;
  cls: string;
} {
  if (v === 1) return { glyph: '▲', cls: 'bg-emerald-600 text-white' };
  if (v === -1) return { glyph: '▼', cls: 'bg-red-600 text-white' };
  if (v === 0) return { glyph: '◆', cls: 'bg-nv-surface-2 text-nv-ink-2' };
  return { glyph: '—', cls: 'bg-nv-canvas text-nv-ink-subtle' };
}

function renderStars(count: number): string {
  const clamped = Math.max(0, Math.min(7, Math.round(count)));
  return '★'.repeat(clamped) + '☆'.repeat(7 - clamped);
}

function fmtPrice(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v >= 1000 ? v.toFixed(1) : v.toFixed(2);
}

function fmtCompactInrCr(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(2)}L Cr`;
  if (Math.abs(v) >= 1000) return `₹${(v / 1000).toFixed(1)}K Cr`;
  return `₹${v.toFixed(0)} Cr`;
}

export const AltronHudOverlay: React.FC<AltronHudOverlayProps> = ({
  symbol,
  interval,
  hud,
  params,
  stock,
  isLoadingMtf,
  isMultichart = false,
  onOpenSettings,
  onSwitchTo15m,
}) => {
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [heatTiles, setHeatTiles] = useState<SectorIndexIntradayTile[]>([]);
  const [heatLoading, setHeatLoading] = useState(false);

  // Only fetch sector intraday heatmap when the user explicitly toggles showHeat ON
  useEffect(() => {
    if (!params.showHeat) return;
    const ctrl = new AbortController();
    setHeatLoading(true);
    fetch('/api/sectors/intraday-heatmap', { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SectorIndexIntradayResponse | null) => {
        if (data?.indices && Array.isArray(data.indices)) {
          setHeatTiles(data.indices);
        }
      })
      .catch(() => {
        // Ignore abort / transient error
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setHeatLoading(false);
      });
    return () => ctrl.abort();
  }, [params.showHeat]);

  if (!hud && !isLoadingMtf) return null;

  const trendCells: Array<{ label: string; val: AltronTrendVal | null | undefined }> = [
    { label: '3m', val: hud?.trendTable.t3m },
    { label: '5m', val: hud?.trendTable.t5m },
    { label: '15m', val: hud?.trendTable.t15m ?? hud?.t15m },
    { label: '1H', val: hud?.trendTable.t1h ?? hud?.t1h },
    { label: '4H', val: hud?.trendTable.t4h ?? hud?.t4h },
    { label: '1D', val: hud?.trendTable.t1d ?? hud?.t1d },
    { label: '1W', val: hud?.trendTable.t1w },
  ];

  const sortedHeat = [...heatTiles]
    .filter((t) => typeof t.openReturnPct === 'number' || typeof t.prevCloseReturnPct === 'number')
    .sort((a, b) => {
      const av = a.openReturnPct ?? a.prevCloseReturnPct ?? -999;
      const bv = b.openReturnPct ?? b.prevCloseReturnPct ?? -999;
      return bv - av;
    })
    .slice(0, 12);

  const orRangeText =
    hud && hud.orH !== null && hud.orL !== null
      ? hud.orStatus === 'BUILDING'
        ? `${fmtPrice(hud.orL)}–${fmtPrice(hud.orH)} (OR)`
        : `${fmtPrice(hud.orL)}–${fmtPrice(hud.orH)} (${hud.orStatus.toLowerCase()})`
      : '—';

  const orBadgeCls =
    hud?.orStatus === 'ABOVE'
      ? 'bg-emerald-600 text-white'
      : hud?.orStatus === 'BELOW'
      ? 'bg-red-600 text-white'
      : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const rsiVal = hud?.rsi;
  const rsiCls =
    typeof rsiVal === 'number'
      ? rsiVal > params.rsiBull
        ? 'bg-emerald-600 text-white'
        : rsiVal < params.rsiBear
        ? 'bg-red-600 text-white'
        : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border'
      : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  const volCls = hud?.volOk
    ? 'bg-emerald-600 text-white'
    : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const gapCls = hud?.starBreakdown.gapRisk
    ? 'bg-emerald-600 text-white'
    : 'bg-red-600/85 text-white';

  const roomCls = hud?.starBreakdown.room
    ? 'bg-emerald-600 text-white'
    : 'bg-amber-600/90 text-white';

  const ctxCls = hud?.starBreakdown.context
    ? 'bg-emerald-600 text-white'
    : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const posCls =
    hud && (hud.tradeDir === 1 || hud.upRun === 1)
      ? 'bg-emerald-600 text-white'
      : hud && (hud.tradeDir === -1 || hud.dnRun === 1)
      ? 'bg-red-600 text-white'
      : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const targetThresh = params.entryFilter === 'STAR_SCORE' ? params.minStars : 7;
  const starsCls =
    hud && hud.stars >= targetThresh
      ? hud.side === 1
        ? 'bg-emerald-600 text-white'
        : 'bg-red-600 text-white'
      : hud && hud.stars >= 5
      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40'
      : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  const modeBadge =
    params.entryFilter === 'STAR_SCORE'
      ? `≥${params.minStars}★`
      : params.entryFilter === 'ALL_7_STAR'
      ? '7/7★'
      : params.entryFilter === 'ALL_5_STAR'
      ? '5★ Core'
      : params.entryFilter === '1D_ONLY'
      ? '1D'
      : 'ORB';

  const lastSkip = hud?.secondCloseLog?.[hud.secondCloseLog.length - 1] ?? null;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none">
      {/* Top-Right Stack: 1. MTF Trend Strip + 2. Altron 7-Star HUD (zero overlap) */}
      {(params.showTrnd || params.showHud) && (
        <div className="pointer-events-none absolute top-2 right-[72px] flex flex-col items-end gap-1.5">
          {params.showTrnd && !isMultichart && (
            <div className="pointer-events-auto flex items-stretch rounded border border-nv-border-strong bg-nv-surface/95 shadow-md overflow-hidden backdrop-blur-xs">
              {trendCells.map((cell) => {
                const { glyph, cls } = trendCompactIcon(cell.val);
                return (
                  <div
                    key={cell.label}
                    title={`${cell.label}: ${trendLabel(cell.val)}`}
                    className="flex flex-col items-center border-r last:border-r-0 border-nv-border min-w-[34px]"
                  >
                    <span className="w-full text-center px-1.5 py-0.5 text-[10px] font-mono font-semibold text-nv-ink-muted bg-nv-surface-2">
                      {cell.label}
                    </span>
                    <span
                      className={`w-full text-center px-1.5 py-0.5 text-[11px] font-mono font-bold leading-none ${cls}`}
                    >
                      {glyph}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {params.showHud && (
            <div className="pointer-events-auto w-[258px] rounded border border-nv-border-strong bg-nv-surface/95 shadow-lg text-[10px] font-mono text-nv-ink backdrop-blur-xs">
              <div className="flex items-center justify-between gap-1 px-2 py-1 bg-nv-surface-2 border-b border-nv-border rounded-t">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold tracking-wide text-nv-ink truncate">ALTRON 7-STAR</span>
              <span className="px-1 py-0.25 rounded-xs bg-nv-accent/15 text-nv-accent text-[9.5px] font-semibold">
                {modeBadge}
              </span>
              {isLoadingMtf && <Loader2 className="w-2.5 h-2.5 animate-spin text-nv-accent shrink-0" />}
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {interval !== '15m' && onSwitchTo15m && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSwitchTo15m();
                  }}
                  title="Altron ORB is calibrated for 15m charts — click to switch to 15m"
                  className="px-1 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 text-[10px] cursor-pointer"
                >
                  15m
                </button>
              )}
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSettings();
                  }}
                  title="Configure Altron 7-Star Overlay inputs"
                  aria-label="Altron settings"
                  className="p-0.5 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-surface-hover cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHudCollapsed((v) => !v);
                }}
                title={hudCollapsed ? 'Expand Altron HUD' : 'Collapse Altron HUD'}
                aria-label={hudCollapsed ? 'Expand Altron HUD' : 'Collapse Altron HUD'}
                className="p-0.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                {hudCollapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
              </button>
            </div>
          </div>

          {!hudCollapsed && hud && (
            <div className="divide-y divide-nv-border text-[10.5px]">
              {/* ★1 MTF Alignment */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">★1 MTF (15m·1H·4H·1D)</span>
                <span className={`px-1.5 py-0.25 rounded-xs font-semibold ${hud.starBreakdown.mtf ? 'bg-emerald-600 text-white' : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border'}`}>
                  {trendCompactIcon(hud.t15m).glyph} {trendCompactIcon(hud.t1h).glyph}{' '}
                  {trendCompactIcon(hud.t4h).glyph} {trendCompactIcon(hud.t1d).glyph}
                </span>
              </div>

              {/* ★2 Trend & Sniper */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">★2 Trend / Sniper</span>
                <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${trendBadgeClass(hud.primTrend)}`}>
                  {trendLabel(hud.primTrend)} · {fmtPrice(hud.sniperLine)}
                </span>
              </div>

              {/* ★3 Momentum & Volume */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">★3 RSI · MACD · {params.volMode === 'SLOT' ? 'SlotV' : 'Vol'}</span>
                <div className="flex items-center gap-1">
                  <span className={`px-1 py-0.25 rounded-xs font-semibold num ${rsiCls}`}>
                    {typeof rsiVal === 'number' ? rsiVal.toFixed(0) : '—'}
                  </span>
                  <span className={`px-1 py-0.25 rounded-xs font-semibold ${trendBadgeClass(hud.advMacd)}`}>
                    {hud.advMacd === 1 ? '▲' : hud.advMacd === -1 ? '▼' : '◆'}
                  </span>
                  <span className={`px-1 py-0.25 rounded-xs font-semibold num ${volCls}`}>
                    {typeof hud.volRatio === 'number' ? `${hud.volRatio.toFixed(1)}×` : '—'}
                  </span>
                </div>
              </div>

              {/* ★4 ORB Range */}
              <div className="grid grid-cols-[auto_1fr] items-center px-2 py-0.5 gap-2">
                <span className="text-nv-ink-muted">★4 ORB</span>
                <span className={`justify-self-end px-1.5 py-0.25 rounded-xs font-semibold num truncate max-w-[165px] ${orBadgeCls}`}>
                  {orRangeText}
                </span>
              </div>

              {/* ★5 Gap / Stop Risk */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">★5 Gap / SL ATR</span>
                <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${gapCls}`}>
                  {hud.starBreakdown.gapRisk ? 'OK' : 'RISK'}{' '}
                  {typeof hud.gapAtr === 'number' ? `${hud.gapAtr >= 0 ? '+' : ''}${hud.gapAtr.toFixed(2)}` : '—'} ·{' '}
                  {typeof hud.stopAtr === 'number' ? `${hud.stopAtr.toFixed(2)}ATR` : '—'}
                </span>
              </div>

              {/* ★6 Room-to-Run */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">★6 Room ({hud.dayZones.length} zones)</span>
                <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${roomCls}`}>
                  {hud.starBreakdown.room ? 'OPEN' : 'WALL'}{' '}
                  {typeof hud.roomDistAtr === 'number' ? `${hud.roomDistAtr.toFixed(2)}ATR` : ''}
                </span>
              </div>

              {/* ★7 Nifty & Auto Sector Context */}
              <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted truncate">
                  ★7 Mkt {hud.sectorSymbol ? `· ${hud.sectorSymbol.replace(/^NIFTY\s+/i, '')}` : ''}
                </span>
                <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${ctxCls}`}>
                  N:{trendCompactIcon(hud.idxTr).glyph} S:{trendCompactIcon(hud.secTr).glyph}{' '}
                  {typeof hud.rsDiff === 'number' ? `${hud.rsDiff >= 0 ? '+' : ''}${hud.rsDiff.toFixed(2)}%` : ''}
                </span>
              </div>

              {/* Optional Ichimoku Gate status if enabled */}
              {params.useIchi && (
                <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-1.5">
                  <span className="text-nv-ink-muted">Ichimoku BUY Gate</span>
                  <span className={`px-1.5 py-0.25 rounded-xs font-semibold ${hud.ichiOk ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>
                    {hud.ichiOk ? 'PASS' : 'WAIT'}
                  </span>
                </div>
              )}

              {/* Stars Summary & Exit Mode */}
              <div className="grid grid-cols-[auto_1fr] items-center px-2 py-0.5 gap-1.5">
                <span className="text-nv-ink-muted">Score ({hud.stars}/7)</span>
                <span className={`justify-self-end px-1.5 py-0.25 rounded-xs font-semibold ${starsCls}`}>
                  {renderStars(hud.stars)} {hud.side === 1 ? 'L' : 'S'}
                </span>
              </div>

              <div className="grid grid-cols-[auto_1fr] items-center px-2 py-1 gap-2 bg-nv-surface-2/85">
                <span className="text-nv-ink-muted">{params.noRunner ? '40/30/30' : 'Runner'}</span>
                <span className={`justify-self-end px-1.5 py-0.25 rounded-xs font-semibold num truncate max-w-[168px] ${posCls}`}>
                  {hud.positionText}
                </span>
              </div>

              {lastSkip && !lastSkip.fired && (
                <div className="px-2 py-0.5 text-[9.5px] text-amber-600 dark:text-amber-300 bg-amber-500/10 truncate rounded-b">
                  2nd {lastSkip.direction === 1 ? '▲' : '▼'} @ {lastSkip.timeIst}: {lastSkip.stars}/7 (Miss:{' '}
                  {lastSkip.failedStars.join(',') || lastSkip.resultText})
                </div>
              )}
            </div>
          )}

          {hudCollapsed && hud && (
            <div className="px-2 py-1 flex items-center justify-between gap-2 text-[10.5px]">
              <span className={`px-1 py-0.25 rounded-xs font-semibold ${starsCls}`}>
                {hud.stars}/7★
              </span>
              <span className={`px-1.5 py-0.25 rounded-xs font-semibold num truncate ${posCls}`}>
                {hud.positionText}
              </span>
              </div>
            )}
          </div>
        )}
        </div>
      )}

      {/* 3. Optional Bottom-Right Sector Heat Map (OFF by default — enabled via Indicator Settings) */}
      {params.showHeat && !isMultichart && (
        <div className="pointer-events-auto absolute bottom-8 right-[72px] w-[256px] rounded border border-nv-border-strong bg-nv-surface/95 shadow-lg text-[11px] font-mono text-nv-ink backdrop-blur-xs">
          <div className="px-2 py-1 bg-nv-surface-2 border-b border-nv-border flex items-center justify-between rounded-t">
            <span className="font-bold text-nv-ink">SECTOR HEAT MAP (% from open)</span>
            {heatLoading && <Loader2 className="w-2.5 h-2.5 animate-spin text-nv-accent" />}
          </div>
          {sortedHeat.length > 0 ? (
            <div className="grid grid-cols-3 gap-0.5 p-1">
              {sortedHeat.map((tile) => {
                const pct = tile.openReturnPct ?? tile.prevCloseReturnPct ?? 0;
                const shortName = tile.name.replace(/^NIFTY\s+/i, '').slice(0, 9);
                const cellBg =
                  pct >= 1.2
                    ? 'bg-emerald-600 text-white'
                    : pct > 0.1
                    ? 'bg-emerald-600/80 text-white'
                    : pct <= -1.2
                    ? 'bg-red-600 text-white'
                    : pct < -0.1
                    ? 'bg-red-600/80 text-white'
                    : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';
                return (
                  <div
                    key={tile.symbol}
                    title={`${tile.name}: ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% from open`}
                    className={`px-1 py-1 rounded-xs text-center leading-tight ${cellBg}`}
                  >
                    <div className="truncate font-semibold text-[11px]">{shortName}</div>
                    <div className="num font-bold">
                      {pct >= 0 ? '+' : ''}
                      {pct.toFixed(2)}%
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-2 py-2 text-nv-ink-muted text-center">
              {heatLoading ? 'Loading NSE sectoral indices...' : 'No intraday sector feed available.'}
            </div>
          )}
        </div>
      )}

      {/* 4. Optional Bottom-Left Fundamentals Box (OFF by default — enabled via Indicator Settings) */}
      {params.showFund && stock && !isMultichart && (
        <div className="pointer-events-auto absolute bottom-8 left-2.5 w-[212px] rounded border border-nv-border-strong bg-nv-surface/95 shadow-lg text-[11px] font-mono text-nv-ink backdrop-blur-xs">
          <div className="px-2 py-1 bg-nv-surface-2 border-b border-nv-border font-bold text-nv-ink rounded-t truncate">
            FUNDAMENTALS · {symbol}
          </div>
          <div className="divide-y divide-nv-border">
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">Market Cap</span>
              <span className="num font-semibold text-nv-ink">{fmtCompactInrCr(stock.marketCapCr)}</span>
            </div>
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">P/E · P/B</span>
              <span className="num font-semibold text-nv-ink">
                {stock.trailingPe > 0 ? stock.trailingPe.toFixed(1) : '—'} ·{' '}
                {stock.pbRatio > 0 ? stock.pbRatio.toFixed(1) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">ROE · ROCE</span>
              <span className="num font-semibold text-nv-ink">
                {Number.isFinite(stock.roePct) ? `${stock.roePct.toFixed(1)}%` : '—'} ·{' '}
                {Number.isFinite(stock.rocePct) ? `${stock.rocePct.toFixed(1)}%` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">OPM</span>
              <span className="num font-semibold text-nv-ink">
                {Number.isFinite(stock.opmPct) ? `${stock.opmPct.toFixed(1)}%` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">Sales / PAT Gr</span>
              <span className="num font-semibold text-nv-ink">
                {Number.isFinite(stock.revenueCagr3yPct) ? `${stock.revenueCagr3yPct.toFixed(0)}%` : '—'} /{' '}
                {Number.isFinite(stock.patCagr3yPct) ? `${stock.patCagr3yPct.toFixed(0)}%` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-nv-ink-muted">VGM Grade</span>
              <span className="num font-semibold text-nv-positive">
                {stock.vgmGrade} ({stock.vgmScore.toFixed(0)})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
