import React from 'react';
import {
  Activity,
  BarChart3,
  BookmarkPlus,
  Briefcase,
  CandlestickChart,
  Layers,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { DeskCopilotAction } from './DeskCopilotDrawer';

export type CopilotStructuredCard =
  | {
      type: 'stock_snapshot';
      ticker: string;
      companyName: string;
      sector: string;
      cmp: number;
      change1dPct: number;
      vgmGrade: string;
      vgmScore: number;
      rsi14: number | null;
      pe: number | null;
      roePct: number | null;
      above200Dma: boolean | null;
      alignment: string | null;
    }
  | {
      type: 'trade_ticket';
      ticker: string;
      side: 'LONG' | 'SHORT';
      source: string;
      entry: number;
      stopLoss: number;
      t1: number;
      t2: number;
      t3: number;
      quantity: number;
      capitalInr: number;
      riskPct: number;
      rupeeRisk: number;
      positionValueInr: number;
      capitalUsedPct: number;
      rrT1: number;
      rrT2: number;
      altronStars?: number | null;
    }
  | {
      type: 'backtest_summary';
      factor: string;
      rebalance: string;
      horizon: string;
      topN: number;
      cagrPct: number;
      benchmarkCagrPct: number;
      alphaPct: number;
      maxDrawdownPct: number;
      sharpeRatio: number;
      winRatePct: number;
      topTickers: string[];
    }
  | {
      type: 'morning_brief';
      asOfIst: string;
      niftyValue: number | null;
      niftyChgPct: number | null;
      vixValue: number | null;
      advancers: number;
      decliners: number;
      above200DmaPct: number;
      fiiNetCr: number | null;
      diiNetCr: number | null;
      topSector: string | null;
      topSectorChgPct: number | null;
      laggingSector: string | null;
      laggingSectorChgPct: number | null;
      criticalAlertsCount: number;
    }
  | {
      type: 'option_chain';
      symbol: string;
      spotPrice: number;
      indiaVix: number;
      atmStrike: number;
      atmIvPct: number;
      ivRank: number;
      pcrOi: number;
      maxPainStrike: number;
      selectedExpiry: string;
      dteDays: number;
      atmStraddleInr: number | null;
      expectedMoveLower: number;
      expectedMoveUpper: number;
      expectedMovePct: number;
      callWallStrike: number | null;
      putWallStrike: number | null;
      sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
      sourceLabel: string;
    }
  | {
      type: 'portfolio_audit';
      portfolioName: string;
      holdingsCount: number;
      totalValueInr: number | null;
      weightedBeta: number | null;
      weightedVgm: number | null;
      above200DmaWeightPct: number | null;
      below200DmaTickers: string[];
      forensicTickers: string[];
      topSector: string | null;
      topSectorWeightPct: number | null;
      stressDown5PctInr: number | null;
    };

interface DeskCopilotCardsProps {
  cards: CopilotStructuredCard[];
  onExecuteAction: (action: DeskCopilotAction) => void;
}

export const DeskCopilotCards: React.FC<DeskCopilotCardsProps> = ({
  cards,
  onExecuteAction,
}) => {
  if (!cards || cards.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-2">
      {cards.map((card, idx) => {
        if (card.type === 'stock_snapshot') {
          const isUp = card.change1dPct >= 0;
          return (
            <div
              key={`snap_${card.ticker}_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/70 p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[12px] font-bold text-nv-ink">
                      {card.ticker}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border font-mono text-[11px] font-semibold text-nv-ink-2">
                      VGM {card.vgmGrade} · {card.vgmScore}
                    </span>
                    {card.above200Dma !== null && (
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold ${
                          card.above200Dma
                            ? 'bg-nv-positive/12 text-nv-positive'
                            : 'bg-nv-negative/12 text-nv-negative'
                        }`}
                      >
                        {card.above200Dma ? '>200D' : '<200D'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-nv-ink-subtle truncate mt-0.5">
                    {card.companyName} · {card.sector}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-[13px] font-bold text-nv-ink">
                    ₹{card.cmp.toLocaleString('en-IN')}
                  </div>
                  <div
                    className={`font-mono text-[11px] font-semibold flex items-center justify-end gap-0.5 ${
                      isUp ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {isUp ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                    {isUp ? '+' : ''}
                    {card.change1dPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="mt-2 pt-2 border-t border-nv-border/60 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div>
                  <span className="text-nv-ink-subtle block">RSI(14)</span>
                  <span className="text-nv-ink font-semibold">{card.rsi14 ?? '—'}</span>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">P/E</span>
                  <span className="text-nv-ink font-semibold">{card.pe ? `${card.pe}x` : '—'}</span>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">ROE</span>
                  <span className="text-nv-ink font-semibold">
                    {card.roePct !== null ? `${card.roePct}%` : '—'}
                  </span>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onExecuteAction({
                      type: 'OPEN_CHART_ALTRON',
                      label: `Altron 15m · ${card.ticker}`,
                      ticker: card.ticker,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-surface border border-nv-border hover:border-nv-border-strong text-[11px] font-medium text-nv-ink cursor-pointer"
                >
                  <Activity className="w-3 h-3 text-nv-positive" />
                  <span>Altron 15m</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onExecuteAction({
                      type: 'ADD_TO_WATCHLIST',
                      label: `Watchlist · ${card.ticker}`,
                      tickers: [card.ticker],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-surface border border-nv-border hover:border-nv-border-strong text-[11px] font-medium text-nv-ink cursor-pointer"
                >
                  <BookmarkPlus className="w-3 h-3 text-nv-primary" />
                  <span>+ Watchlist</span>
                </button>
              </div>
            </div>
          );
        }

        if (card.type === 'trade_ticket') {
          const isLong = card.side === 'LONG';
          return (
            <div
              key={`ticket_${card.ticker}_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/80 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-nv-border/70">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-bold ${
                      isLong
                        ? 'bg-nv-positive/15 text-nv-positive'
                        : 'bg-nv-negative/15 text-nv-negative'
                    }`}
                  >
                    {card.side}
                  </span>
                  <span className="font-mono text-[12px] font-bold text-nv-ink">
                    {card.ticker}
                  </span>
                  {typeof card.altronStars === 'number' && (
                    <span className="font-mono text-[11px] font-semibold text-nv-warn">
                      {card.altronStars}★
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-nv-ink-subtle truncate">
                  {card.source}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="rounded bg-nv-surface/80 p-1.5 border border-nv-border/60">
                  <span className="block text-[11px] text-nv-ink-subtle">QTY</span>
                  <span className="text-[12px] font-bold text-nv-ink">
                    {card.quantity.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="rounded bg-nv-surface/80 p-1.5 border border-nv-border/60">
                  <span className="block text-[11px] text-nv-ink-subtle">ENTRY</span>
                  <span className="text-xs font-semibold text-nv-ink">
                    ₹{card.entry.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="rounded bg-nv-negative/8 p-1.5 border border-nv-negative/25">
                  <span className="block text-[11px] text-nv-negative">STOP LOSS</span>
                  <span className="text-xs font-semibold text-nv-negative">
                    ₹{card.stopLoss.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="text-nv-positive">
                  T1: <span className="font-semibold">₹{card.t1}</span> ({card.rrT1}R)
                </div>
                <div className="text-nv-positive">
                  T2: <span className="font-semibold">₹{card.t2}</span> ({card.rrT2}R)
                </div>
                <div className="text-nv-positive">
                  T3: <span className="font-semibold">₹{card.t3}</span>
                </div>
              </div>

              <div className="mt-2 pt-2 border-t border-nv-border/60 flex items-center justify-between gap-2 text-[11px] font-mono text-nv-ink-subtle">
                <span>
                  Risk: <strong className="text-nv-ink">₹{card.rupeeRisk.toLocaleString('en-IN')}</strong> ({card.riskPct}%)
                </span>
                <span>
                  Deploy: <strong className="text-nv-ink">₹{card.positionValueInr.toLocaleString('en-IN')}</strong> ({card.capitalUsedPct}%)
                </span>
              </div>

              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onExecuteAction({
                      type: 'OPEN_CHART_ALTRON',
                      label: `Altron 15m · ${card.ticker}`,
                      ticker: card.ticker,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-primary text-nv-on-primary text-[11px] font-semibold cursor-pointer hover:opacity-90"
                >
                  <CandlestickChart className="w-3 h-3" />
                  <span>Verify on Altron 15m Chart</span>
                </button>
              </div>
            </div>
          );
        }

        if (card.type === 'backtest_summary') {
          const alphaPos = card.alphaPct >= 0;
          return (
            <div
              key={`bt_${card.factor}_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/75 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-nv-border/60">
                <div className="flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-nv-primary" />
                  <span className="font-mono text-[11px] font-bold text-nv-ink">
                    {card.factor} · Top {card.topN}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-nv-ink-subtle">
                  {card.horizon} · {card.rebalance}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">CAGR</span>
                  <span className="font-bold text-nv-positive">{card.cagrPct}%</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">ALPHA</span>
                  <span className={`font-bold ${alphaPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
                    {alphaPos ? '+' : ''}
                    {card.alphaPct}%
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">MAX DD</span>
                  <span className="font-semibold text-nv-negative">{card.maxDrawdownPct}%</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">SHARPE</span>
                  <span className="font-semibold text-nv-ink">{card.sharpeRatio}</span>
                </div>
              </div>
            </div>
          );
        }

        if (card.type === 'morning_brief') {
          const niftyUp = (card.niftyChgPct ?? 0) >= 0;
          return (
            <div
              key={`mb_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/75 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-nv-border/60">
                <span className="font-mono text-[11px] font-bold text-nv-ink uppercase tracking-wide">
                  Desk Tape Snapshot
                </span>
                <span className="font-mono text-[11px] text-nv-ink-subtle">{card.asOfIst}</span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">NIFTY 50</span>
                  <span className="font-bold text-nv-ink">
                    {card.niftyValue?.toLocaleString('en-IN') ?? '—'}
                  </span>
                  {card.niftyChgPct !== null && (
                    <span
                      className={`ml-1 text-[11px] ${
                        niftyUp ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {niftyUp ? '+' : ''}
                      {card.niftyChgPct}%
                    </span>
                  )}
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">INDIA VIX</span>
                  <span className="font-bold text-nv-ink">{card.vixValue ?? '—'}</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">&gt;200 DMA</span>
                  <span className="font-bold text-nv-ink">{card.above200DmaPct}%</span>
                </div>
              </div>
              <div className="mt-2 pt-1.5 border-t border-nv-border/50 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[11px] text-nv-ink-subtle">
                <span>
                  Breadth: <strong className="text-nv-positive">{card.advancers}↑</strong> /{' '}
                  <strong className="text-nv-negative">{card.decliners}↓</strong>
                </span>
                {card.topSector && (
                  <span>
                    Leader:{' '}
                    <strong className="text-nv-ink">
                      {card.topSector}{' '}
                      {card.topSectorChgPct !== null
                        ? `(${card.topSectorChgPct >= 0 ? '+' : ''}${card.topSectorChgPct}%)`
                        : ''}
                    </strong>
                  </span>
                )}
                {card.criticalAlertsCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-nv-warn font-semibold">
                    <ShieldAlert className="w-3 h-3" />
                    {card.criticalAlertsCount} alerts
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (card.type === 'option_chain') {
          const isBrokerLive = card.sourceMode === 'BROKER_LIVE';
          return (
            <div
              key={`opt_${card.symbol}_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/80 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-nv-border/60">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Layers className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                  <span className="font-mono text-xs font-bold text-nv-ink truncate">
                    {card.symbol}
                  </span>
                  <span className="font-mono text-[11px] text-nv-ink-subtle shrink-0">
                    {card.selectedExpiry} ({card.dteDays}d)
                  </span>
                </div>
                <span
                  title={card.sourceLabel}
                  className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold shrink-0 ${
                    isBrokerLive
                      ? 'bg-nv-positive/12 text-nv-positive'
                      : 'bg-nv-surface-2 border border-nv-border text-nv-ink-muted'
                  }`}
                >
                  {isBrokerLive ? 'LIVE CHAIN' : card.sourceMode === 'NSE_PUBLIC' ? 'NSE OI' : 'BSM MODEL'}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">SPOT / ATM</span>
                  <span className="font-bold text-nv-ink">
                    ₹{card.spotPrice.toLocaleString('en-IN')}
                  </span>
                  <span className="text-[11px] text-nv-ink-muted ml-1">({card.atmStrike})</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">PCR (OI)</span>
                  <span
                    className={`font-bold ${
                      card.pcrOi >= 1.1
                        ? 'text-nv-positive'
                        : card.pcrOi <= 0.75
                        ? 'text-nv-negative'
                        : 'text-nv-ink'
                    }`}
                  >
                    {card.pcrOi.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">MAX PAIN</span>
                  <span className="font-bold text-nv-ink">
                    {card.maxPainStrike.toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">ATM IV / IVR</span>
                  <span className="font-semibold text-nv-ink">
                    {card.atmIvPct}% <span className="text-nv-ink-subtle">({card.ivRank})</span>
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">STRADDLE</span>
                  <span className="font-semibold text-nv-ink">
                    {card.atmStraddleInr !== null ? `₹${card.atmStraddleInr.toLocaleString('en-IN')}` : '—'}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">1σ MOVE</span>
                  <span className="font-semibold text-nv-ink">±{card.expectedMovePct}%</span>
                </div>
              </div>

              <div className="mt-2 pt-1.5 border-t border-nv-border/50 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[11px] text-nv-ink-subtle">
                <span>
                  Range:{' '}
                  <strong className="text-nv-ink">
                    {card.expectedMoveLower.toLocaleString('en-IN')}–{card.expectedMoveUpper.toLocaleString('en-IN')}
                  </strong>
                </span>
                <span>
                  Put Wall <strong className="text-nv-positive">{card.putWallStrike ?? '—'}</strong> · Call Wall{' '}
                  <strong className="text-nv-negative">{card.callWallStrike ?? '—'}</strong>
                </span>
              </div>

              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onExecuteAction({
                      type: 'NAVIGATE_SECTION',
                      label: 'Open Options & Strategy Lab',
                      section: 'options-opstra',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-surface border border-nv-border hover:border-nv-border-strong text-[11px] font-medium text-nv-ink cursor-pointer"
                >
                  <Layers className="w-3 h-3 text-nv-accent" />
                  <span>Options &amp; Strategy Lab</span>
                </button>
              </div>
            </div>
          );
        }

        if (card.type === 'portfolio_audit') {
          return (
            <div
              key={`pa_${idx}`}
              className="rounded-lg border border-nv-border bg-nv-bg/80 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-nv-border/60">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Briefcase className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                  <span className="font-mono text-[11px] font-bold text-nv-ink truncate">
                    {card.portfolioName}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-nv-ink-subtle shrink-0">
                  {card.holdingsCount} holdings
                  {card.totalValueInr !== null ? ` · ₹${card.totalValueInr.toLocaleString('en-IN')}` : ''}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">BETA</span>
                  <span className="font-bold text-nv-ink">{card.weightedBeta ?? '—'}</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">AVG VGM</span>
                  <span className="font-bold text-nv-ink">{card.weightedVgm ?? '—'}</span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">&gt;200 DMA</span>
                  <span
                    className={`font-bold ${
                      (card.above200DmaWeightPct ?? 100) >= 65 ? 'text-nv-positive' : 'text-nv-warn'
                    }`}
                  >
                    {card.above200DmaWeightPct !== null ? `${card.above200DmaWeightPct}%` : '—'}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-nv-ink-subtle">NIFTY -5%</span>
                  <span className="font-semibold text-nv-negative">
                    {card.stressDown5PctInr !== null
                      ? `-₹${Math.abs(card.stressDown5PctInr).toLocaleString('en-IN')}`
                      : '—'}
                  </span>
                </div>
              </div>

              {(card.below200DmaTickers.length > 0 || card.forensicTickers.length > 0 || card.topSector) && (
                <div className="mt-2 pt-1.5 border-t border-nv-border/50 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-nv-ink-subtle">
                  {card.topSector && (
                    <span>
                      Top Sector: <strong className="text-nv-ink">{card.topSector}</strong> ({card.topSectorWeightPct}%)
                    </span>
                  )}
                  {card.below200DmaTickers.length > 0 && (
                    <span className="text-nv-negative">
                      &lt;200D: <strong>{card.below200DmaTickers.slice(0, 4).join(', ')}</strong>
                    </span>
                  )}
                  {card.forensicTickers.length > 0 && (
                    <span className="text-nv-warn">
                      Forensic: <strong>{card.forensicTickers.join(', ')}</strong>
                    </span>
                  )}
                </div>
              )}

              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onExecuteAction({
                      type: 'NAVIGATE_SECTION',
                      label: 'Open Portfolio Quant',
                      section: 'portfolio',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-surface border border-nv-border hover:border-nv-border-strong text-[11px] font-medium text-nv-ink cursor-pointer"
                >
                  <Briefcase className="w-3 h-3 text-nv-accent" />
                  <span>Open Portfolio Quant</span>
                </button>
              </div>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
};
