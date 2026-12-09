import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Plus, ShieldCheck, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  extractStockVgmFactors,
  findBestPeerTickers,
  isBfsiStock,
  validateAndBuildPeerComparison,
} from '../../../server/engines/vgmEngine';
import type { PeerCompareResponse, StockRecord } from '../../types/market';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector, getStockIndustry, getStockPiotroskiScore } from '../../utils/stockDisplay';
import { GradeBadge, SectorBadge } from '../ui/Badges';

interface PeerCompareViewProps {
  stocks: StockRecord[];
  selectedTickers: string[];
  onChangeTickers: (tickers: string[]) => void;
  onInspectStock: (ticker: string) => void;
}

const LINE_COLORS = ['#F59E0B', '#10B981', '#38BDF8', '#A78BFA'];

interface MatrixRowSpec {
  key: string;
  label: string;
  mode?: 'max' | 'min_positive';
  extract?: (s: StockRecord) => number;
  isValid?: (s: StockRecord, val: number) => boolean;
  render: (s: StockRecord, isBest: boolean) => React.ReactNode;
}

export const PeerCompareView: React.FC<PeerCompareViewProps> = ({
  stocks,
  selectedTickers,
  onChangeTickers,
  onInspectStock,
}) => {
  const [sameIndustryOnly, setSameIndustryOnly] = useState(false);
  const [ratioMode, setRatioMode] = useState<'PROFITABILITY' | 'VALUATION'>('PROFITABILITY');
  const [addTicker, setAddTicker] = useState('');
  const [isHydratingPeers, setIsHydratingPeers] = useState(false);
  const [apiGuardStatus, setApiGuardStatus] = useState<{
    verified: boolean;
    error: string | null;
  }>({ verified: false, error: null });
  const [apiData, setApiData] = useState<PeerCompareResponse | null>(null);

  const primaryTicker = selectedTickers[0] && stocks.some((s) => s.ticker === selectedTickers[0])
    ? selectedTickers[0]
    : stocks[0]?.ticker ?? 'TCS';

  const primaryStock = useMemo(
    () => stocks.find((s) => s.ticker === primaryTicker) ?? stocks[0],
    [stocks, primaryTicker]
  );

  // Strict UI same-sector (and optional exact-industry) filtering
  const eligibleSameSectorPeers = useMemo(() => {
    if (!primaryStock) return [];
    const primarySector = getDisplaySector(primaryStock);
    const primaryIndustry = getStockIndustry(primaryStock);
    return stocks
      .filter(
        (s) =>
          s.ticker !== primaryStock.ticker &&
          getDisplaySector(s) === primarySector &&
          (!sameIndustryOnly || getStockIndustry(s) === primaryIndustry)
      )
      .sort((a, b) => b.vgmScore - a.vgmScore || b.marketCapCr - a.marketCapCr);
  }, [stocks, primaryStock, sameIndustryOnly]);

  // Enforce strict same-sector basket whenever primary or toggle changes
  const validPeerTickers = useMemo(() => {
    const eligibleSet = new Set(eligibleSameSectorPeers.map((s) => s.ticker));
    const kept = selectedTickers.slice(1).filter((t) => eligibleSet.has(t)).slice(0, 3);
    if (kept.length > 0) return kept;
    return eligibleSameSectorPeers.slice(0, Math.min(2, eligibleSameSectorPeers.length)).map((s) => s.ticker);
  }, [selectedTickers, eligibleSameSectorPeers]);

  // Keep parent state synchronized if an invalid cross-sector or cross-industry peer was pruned
  useEffect(() => {
    if (!primaryStock) return;
    const normalized = [primaryStock.ticker, ...validPeerTickers];
    if (
      normalized.length !== selectedTickers.length ||
      normalized.some((t, i) => t !== selectedTickers[i])
    ) {
      onChangeTickers(normalized);
    }
  }, [primaryStock, validPeerTickers, selectedTickers, onChangeTickers]);

  // Deterministic local computation as instant baseline
  const localComparison = useMemo(() => {
    if (!primaryStock) return null;
    const res = validateAndBuildPeerComparison(
      stocks,
      primaryStock.ticker,
      validPeerTickers,
      sameIndustryOnly
    );
    return res.ok ? res.data : null;
  }, [stocks, primaryStock, validPeerTickers, sameIndustryOnly]);

  // Validate & auto-hydrate live peer basket via strict backend API guard (/api/peer-compare)
  useEffect(() => {
    if (!primaryStock) return;
    let active = true;
    setIsHydratingPeers(true);
    const params = new URLSearchParams({
      primary: primaryStock.ticker,
      peers: validPeerTickers.join(','),
      sameIndustry: String(sameIndustryOnly),
    });

    fetch(`/api/peer-compare?${params.toString()}`)
      .then(async (res) => {
        const body = await res.json();
        if (!active) return;
        setIsHydratingPeers(false);
        if (!res.ok) {
          setApiGuardStatus({ verified: false, error: body.error || 'Peer comparison blocked by guard.' });
        } else {
          setApiData(body as PeerCompareResponse);
          setApiGuardStatus({ verified: true, error: null });
        }
      })
      .catch(() => {
        if (active) {
          setIsHydratingPeers(false);
          setApiGuardStatus({ verified: false, error: null });
        }
      });

    return () => {
      active = false;
    };
  }, [primaryStock, validPeerTickers, sameIndustryOnly]);

  const apiPeersMatch =
    apiData !== null &&
    apiData.primary.ticker === primaryStock?.ticker &&
    apiData.sameIndustryOnly === sameIndustryOnly &&
    apiData.peers.map((p) => p.ticker).join(',') === validPeerTickers.join(',');

  const activeComparison = apiPeersMatch ? apiData : localComparison;

  const basket: StockRecord[] = useMemo(() => {
    if (!activeComparison) return primaryStock ? [primaryStock] : [];
    return [activeComparison.primary, ...activeComparison.peers];
  }, [activeComparison, primaryStock]);

  const availableToAdd = useMemo(() => {
    const activeSet = new Set(basket.map((s) => s.ticker));
    return eligibleSameSectorPeers.filter((s) => !activeSet.has(s.ticker));
  }, [eligibleSameSectorPeers, basket]);

  const handlePrimaryChange = (nextPrimaryTicker: string) => {
    const nextPrimary = stocks.find((s) => s.ticker === nextPrimaryTicker);
    if (!nextPrimary) return;
    const nextSector = getDisplaySector(nextPrimary);
    const nextIndustry = getStockIndustry(nextPrimary);
    const nextEligible = stocks
      .filter(
        (s) =>
          s.ticker !== nextPrimary.ticker &&
          getDisplaySector(s) === nextSector &&
          (!sameIndustryOnly || getStockIndustry(s) === nextIndustry)
      )
      .sort((a, b) => b.vgmScore - a.vgmScore);
    const defaultPeers = nextEligible.slice(0, Math.min(2, nextEligible.length)).map((s) => s.ticker);
    onChangeTickers([nextPrimary.ticker, ...defaultPeers]);
    setAddTicker('');
  };

  const handleAddPeer = () => {
    if (!addTicker || basket.length >= 4 || !primaryStock) return;
    const candidate = eligibleSameSectorPeers.find((s) => s.ticker === addTicker);
    if (!candidate) return;
    onChangeTickers([primaryStock.ticker, ...validPeerTickers, candidate.ticker]);
    setAddTicker('');
  };

  const handleRemovePeer = (ticker: string) => {
    if (!primaryStock || ticker === primaryStock.ticker || basket.length <= 2) return;
    onChangeTickers([primaryStock.ticker, ...validPeerTickers.filter((t) => t !== ticker)]);
  };

  const rebasedSeries = activeComparison?.rebasedSeries12m ?? [];

  const radarData = useMemo(() => {
    if (basket.length === 0) return [];
    const axes = [
      {
        axis: 'Value (V)',
        extract: (s: StockRecord) => extractStockVgmFactors(s).vScore ?? 50,
      },
      {
        axis: 'Growth (G)',
        extract: (s: StockRecord) => extractStockVgmFactors(s).gScore ?? 50,
      },
      {
        axis: 'Momentum (M)',
        extract: (s: StockRecord) => extractStockVgmFactors(s).mScore ?? 50,
      },
      {
        axis: 'Return Ratios',
        extract: (s: StockRecord) => {
          const valid = [
            s.roePct !== 0 ? s.roePct : null,
            !isBfsiStock(s) && s.rocePct !== 0 ? s.rocePct : null,
          ].filter((v): v is number => v !== null);
          const avgRet = valid.length > 0 ? valid.reduce((a, b) => a + b, 0) / valid.length : 0;
          return Math.max(0, Math.min(100, avgRet * 2.5));
        },
      },
      {
        axis: 'Margin & Quality',
        extract: (s: StockRecord) => {
          const f = getStockPiotroskiScore(s) ?? 5;
          if (isBfsiStock(s)) {
            return Math.max(0, Math.min(100, s.roePct * 2.4 + s.epsGrowthPct * 1.1));
          }
          return Math.max(0, Math.min(100, s.opmPct * 2.1 + f * 4.5));
        },
      },
    ];
    return axes.map((a) => {
      const row: Record<string, string | number> = { axis: a.axis };
      for (const s of basket) {
        row[s.ticker] = Number(a.extract(s).toFixed(1));
      }
      return row;
    });
  }, [basket]);

  const basketIsBfsi = useMemo(
    () => basket.length > 0 && basket.every((s) => isBfsiStock(s)),
    [basket]
  );

  const ratioBarData = useMemo(() => {
    if (basket.length === 0) return [];
    const specs =
      ratioMode === 'PROFITABILITY'
        ? basketIsBfsi
          ? [
              { metric: 'ROE %', extract: (s: StockRecord) => (s.roePct !== 0 ? s.roePct : null) },
              { metric: 'EPS Gr %', extract: (s: StockRecord) => (s.epsGrowthPct !== 0 ? s.epsGrowthPct : null) },
              { metric: '3Y Sales Gr %', extract: (s: StockRecord) => (s.revenueCagr3yPct !== 0 ? s.revenueCagr3yPct : null) },
              { metric: '3Y PAT Gr %', extract: (s: StockRecord) => (s.patCagr3yPct !== 0 ? s.patCagr3yPct : null) },
            ]
          : [
              { metric: 'OPM %', extract: (s: StockRecord) => (s.opmPct !== 0 ? s.opmPct : null) },
              { metric: 'ROE %', extract: (s: StockRecord) => (s.roePct !== 0 ? s.roePct : null) },
              { metric: 'ROCE %', extract: (s: StockRecord) => (s.rocePct !== 0 ? s.rocePct : null) },
              { metric: '3Y PAT Gr %', extract: (s: StockRecord) => (s.patCagr3yPct !== 0 ? s.patCagr3yPct : null) },
            ]
        : basketIsBfsi
        ? [
            { metric: 'Trail P/E', extract: (s: StockRecord) => (s.trailingPe > 0 ? s.trailingPe : null) },
            { metric: 'Fwd P/E', extract: (s: StockRecord) => (s.fwdPe > 0 ? s.fwdPe : null) },
            { metric: 'P/B Ratio', extract: (s: StockRecord) => (s.pbRatio > 0 ? s.pbRatio : null) },
          ]
        : [
            { metric: 'Trail P/E', extract: (s: StockRecord) => (s.trailingPe > 0 ? s.trailingPe : null) },
            { metric: 'Fwd P/E', extract: (s: StockRecord) => (s.fwdPe > 0 ? s.fwdPe : null) },
            { metric: 'EV/EBITDA', extract: (s: StockRecord) => (s.evEbitda > 0 ? s.evEbitda : null) },
            { metric: 'P/B Ratio', extract: (s: StockRecord) => (s.pbRatio > 0 ? s.pbRatio : null) },
          ];
    return specs.map((spec) => {
      const row: Record<string, string | number | null> = { metric: spec.metric };
      for (const s of basket) {
        const val = spec.extract(s);
        row[s.ticker] = val !== null && Number.isFinite(val) ? Number(val.toFixed(2)) : null;
      }
      return row;
    });
  }, [basket, basketIsBfsi, ratioMode]);

  const matrixRows: MatrixRowSpec[] = useMemo(
    () => [
      {
        key: 'cmp',
        label: 'CMP (INR)',
        render: (s) => <span className="num font-semibold text-nv-ink">{formatInr(s.cmp)}</span>,
      },
      {
        key: 'marketCapCr',
        label: 'Market Cap (INR Cr)',
        mode: 'max',
        extract: (s) => s.marketCapCr,
        isValid: (_s, v) => v > 0,
        render: (s, isBest) => (
          <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
            {formatInrCr(s.marketCapCr)}
          </span>
        ),
      },
      {
        key: 'vgm',
        label: 'V / G / M / VGM Grades',
        mode: 'max',
        extract: (s) => s.vgmScore,
        isValid: (_s, v) => v >= 0,
        render: (s, isBest) => (
          <div className="inline-flex items-center justify-end gap-1">
            <GradeBadge grade={s.vGrade} />
            <GradeBadge grade={s.gGrade} />
            <GradeBadge grade={s.mGrade} />
            <GradeBadge grade={s.vgmGrade} emphasis />
            <span className={`num text-[11px] ml-1 ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-muted'}`}>
              {s.vgmScore}p
            </span>
          </div>
        ),
      },
      {
        key: 'trailingPe',
        label: 'Trailing P/E',
        mode: 'min_positive',
        extract: (s) => s.trailingPe,
        isValid: (_s, v) => v > 0,
        render: (s, isBest) =>
          s.trailingPe > 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.trailingPe.toFixed(1)}x
            </span>
          ) : (
            <span className="num text-nv-ink-subtle" title="Negative or unavailable TTM earnings">
              —
            </span>
          ),
      },
      {
        key: 'fwdPe',
        label: 'Forward P/E',
        mode: 'min_positive',
        extract: (s) => s.fwdPe,
        isValid: (_s, v) => v > 0,
        render: (s, isBest) =>
          s.fwdPe > 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.fwdPe.toFixed(1)}x
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'pbRatio',
        label: 'P/B Ratio',
        mode: 'min_positive',
        extract: (s) => s.pbRatio,
        isValid: (_s, v) => v > 0,
        render: (s, isBest) =>
          s.pbRatio > 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.pbRatio.toFixed(2)}x
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'evEbitda',
        label: 'EV / EBITDA',
        mode: 'min_positive',
        extract: (s) => s.evEbitda,
        isValid: (s, v) => !isBfsiStock(s) && v > 0,
        render: (s, isBest) =>
          isBfsiStock(s) ? (
            <span className="text-[11px] text-nv-ink-subtle italic">N/A (BFSI)</span>
          ) : s.evEbitda > 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.evEbitda.toFixed(1)}x
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'opmPct',
        label: 'OPM %',
        mode: 'max',
        extract: (s) => s.opmPct,
        isValid: (s, v) => !isBfsiStock(s) && v !== 0,
        render: (s, isBest) =>
          isBfsiStock(s) ? (
            <span className="text-[11px] text-nv-ink-subtle italic">N/A (BFSI)</span>
          ) : s.opmPct !== 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.opmPct.toFixed(1)}%
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'roePct',
        label: 'ROE %',
        mode: 'max',
        extract: (s) => s.roePct,
        isValid: (_s, v) => v !== 0,
        render: (s, isBest) =>
          s.roePct !== 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.roePct.toFixed(1)}%
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'rocePct',
        label: 'ROCE %',
        mode: 'max',
        extract: (s) => s.rocePct,
        isValid: (s, v) => !isBfsiStock(s) && v !== 0,
        render: (s, isBest) =>
          isBfsiStock(s) ? (
            <span className="text-[11px] text-nv-ink-subtle italic">N/A (BFSI)</span>
          ) : s.rocePct !== 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.rocePct.toFixed(1)}%
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'revenueCagr3yPct',
        label: '3Y Sales CAGR %',
        mode: 'max',
        extract: (s) => s.revenueCagr3yPct,
        isValid: (_s, v) => v !== 0,
        render: (s, isBest) =>
          s.revenueCagr3yPct !== 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {formatSignedPct(s.revenueCagr3yPct, 1)}
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'patCagr3yPct',
        label: '3Y PAT CAGR %',
        mode: 'max',
        extract: (s) => s.patCagr3yPct,
        isValid: (_s, v) => v !== 0,
        render: (s, isBest) =>
          s.patCagr3yPct !== 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {formatSignedPct(s.patCagr3yPct, 1)}
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
      {
        key: 'dividendYieldPct',
        label: 'Dividend Yield %',
        mode: 'max',
        extract: (s) => s.dividendYieldPct,
        isValid: (_s, v) => v > 0,
        render: (s, isBest) =>
          s.dividendYieldPct > 0 ? (
            <span className={`num ${isBest ? 'text-nv-positive font-bold' : 'text-nv-ink-2'}`}>
              {s.dividendYieldPct.toFixed(2)}%
            </span>
          ) : (
            <span className="num text-nv-ink-subtle">—</span>
          ),
      },
    ],
    []
  );

  if (!primaryStock) return null;

  return (
    <div className="space-y-3.5" data-testid="compare-view">
      {/* Strict Same-Sector Peer Selector & Guard Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Primary Stock Selector */}
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-2 text-[11px] text-nv-ink-muted">
              <span className="uppercase tracking-wider font-semibold text-nv-accent whitespace-nowrap">
                Primary Stock
              </span>
              <select
                value={primaryStock.ticker}
                onChange={(e) => handlePrimaryChange(e.target.value)}
                aria-label="Select primary stock for peer comparison"
                className="h-8 px-2.5 bg-nv-canvas border border-nv-accent/50 rounded-md text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
              >
                {stocks.map((s) => (
                  <option key={s.ticker} value={s.ticker}>
                    {s.ticker} — {s.name} ({getDisplaySector(s)})
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={sameIndustryOnly}
                onChange={(e) => setSameIndustryOnly(e.target.checked)}
                aria-label="Restrict peers to exact industry"
                className="accent-nv-accent"
              />
              <span>Exact Industry Only</span>
            </label>
          </div>

          {/* Add Same-Sector Peer Control */}
          <div className="flex items-center gap-2">
            <select
              value={addTicker}
              onChange={(e) => setAddTicker(e.target.value)}
              aria-label="Add same-sector peer to comparison"
              disabled={basket.length >= 4 || availableToAdd.length === 0}
              className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink focus:outline-none focus:border-nv-accent disabled:opacity-50"
            >
              <option value="">
                {basket.length >= 4
                  ? 'Max 4 peers selected'
                  : availableToAdd.length === 0
                  ? `All ${getDisplaySector(primaryStock)} peers added`
                  : `Add ${getDisplaySector(primaryStock)} peer...`}
              </option>
              {availableToAdd.map((s) => (
                <option key={s.ticker} value={s.ticker}>
                  {s.ticker} — {s.name} ({getStockIndustry(s) ?? '—'})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAddPeer}
              disabled={!addTicker || basket.length >= 4}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-40 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Peer
            </button>
          </div>
        </div>

        {/* Active Peer Chips + Strict Sector Lock Info */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-nv-border/80">
          <div className="flex flex-wrap items-center gap-2">
            {basket.map((s, idx) => {
              const isPrimary = idx === 0;
              return (
                <span
                  key={s.ticker}
                  className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-mono border ${
                    isPrimary
                      ? 'bg-nv-accent/10 border-nv-accent/40 text-nv-ink'
                      : 'bg-nv-surface-2 border-nv-border-strong text-nv-ink'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                  />
                  <button
                    type="button"
                    onClick={() => onInspectStock(s.ticker)}
                    className="hover:text-nv-accent cursor-pointer font-semibold"
                  >
                    {s.ticker}
                  </button>
                  {isPrimary && (
                    <span className="text-[11px] text-nv-accent uppercase">Primary</span>
                  )}
                  {!isPrimary && basket.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleRemovePeer(s.ticker)}
                      aria-label={`Remove ${s.ticker} from comparison`}
                      className="text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-nv-ink-muted">
            <Lock className="w-3.5 h-3.5 text-nv-accent" />
            <span>
              Sector Lock: <strong className="text-nv-ink">{getDisplaySector(primaryStock)}</strong>
              {sameIndustryOnly ? ` · ${getStockIndustry(primaryStock) ?? '—'}` : ''}
            </span>
            {isHydratingPeers ? (
              <span className="inline-flex items-center gap-1 text-nv-accent font-mono text-[11px] ml-1">
                Hydrating audited data...
              </span>
            ) : apiGuardStatus.verified ? (
              <span className="inline-flex items-center gap-1 text-nv-positive font-mono text-[11px] ml-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                API Guard OK
              </span>
            ) : null}
          </div>
        </div>

        {apiGuardStatus.error && (
          <div role="alert" className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-1.5">
            {apiGuardStatus.error}
          </div>
        )}
      </div>

      {/* 12-Month Rebased Price Performance Line Chart (Rebased = 100) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              12-Month Rebased Price Performance (Base = 100)
            </h2>
            <p className="text-[11px] text-nv-ink-muted">
              Indexed relative performance across {getDisplaySector(primaryStock)} peers (12M live series)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {basket.map((s, idx) => {
              const lastPoint = rebasedSeries[rebasedSeries.length - 1];
              const lastVal = lastPoint ? Number(lastPoint[s.ticker] ?? 100) : 100;
              const deltaPct = lastVal - 100;
              return (
                <div key={s.ticker} className="inline-flex items-center gap-1.5 text-[11px] num">
                  <span
                    className="w-2.5 h-0.5 inline-block"
                    style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                  />
                  <span className="font-semibold text-nv-ink">{s.ticker}</span>
                  <span className={deltaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                    {lastVal.toFixed(1)} ({formatSignedPct(deltaPct, 1)})
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="h-[250px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rebasedSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
              <XAxis
                dataKey="month"
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                tickLine={false}
              />
              <YAxis
                domain={['auto', 'auto']}
                width={44}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'var(--nv-chart-tooltip-bg)',
                  borderColor: 'var(--nv-chart-tooltip-border)',
                  borderRadius: 6,
                  fontSize: 11,
                  fontFamily: 'JetBrains Mono, monospace',
                }}
                formatter={(value, name) => {
                  const num = Number(value);
                  const pct = num - 100;
                  return [`${num.toFixed(1)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`, String(name)];
                }}
              />
              {basket.map((s, idx) => (
                <Line
                  key={s.ticker}
                  type="monotone"
                  dataKey={s.ticker}
                  name={s.ticker}
                  stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                  strokeWidth={idx === 0 ? 2.5 : 2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 5-Axis Factor Radar & Fundamental Ratios Grouped Bar Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" data-testid="peer-analytics-charts">
        {/* 5-Axis Peer Factor Radar */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                5-Axis Factor &amp; Quality Fingerprint
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Normalized 0–100 profile across Valuation, Growth, Momentum, Returns &amp; Margin Quality
              </p>
            </div>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="74%">
                <PolarGrid stroke="var(--nv-chart-grid)" />
                <PolarAngleAxis
                  dataKey="axis"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }}
                />
                <PolarRadiusAxis
                  domain={[0, 100]}
                  tickCount={5}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                />
                {basket.map((s, idx) => {
                  const color = LINE_COLORS[idx % LINE_COLORS.length];
                  return (
                    <Radar
                      key={s.ticker}
                      name={s.ticker}
                      dataKey={s.ticker}
                      stroke={color}
                      fill={color}
                      fillOpacity={idx === 0 ? 0.22 : 0.1}
                      strokeWidth={idx === 0 ? 2.2 : 1.6}
                    />
                  );
                })}
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Fundamental Returns vs Multiples Grouped Bar Chart */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                Fundamentals &amp; Multiples Comparison
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Side-by-side ratio comparison across selected {getDisplaySector(primaryStock)} peers
              </p>
            </div>
            <div
              className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px]"
              role="group"
              aria-label="Toggle ratio comparison group"
            >
              <button
                type="button"
                onClick={() => setRatioMode('PROFITABILITY')}
                className={`px-2 py-1 rounded cursor-pointer whitespace-nowrap ${
                  ratioMode === 'PROFITABILITY'
                    ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Returns &amp; Growth (%)
              </button>
              <button
                type="button"
                onClick={() => setRatioMode('VALUATION')}
                className={`px-2 py-1 rounded cursor-pointer whitespace-nowrap ${
                  ratioMode === 'VALUATION'
                    ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Multiples (x)
              </button>
            </div>
          </div>

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ratioBarData} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                <XAxis
                  dataKey="metric"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${v}${ratioMode === 'PROFITABILITY' ? '%' : 'x'}`}
                />
                <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value, name) => [
                    value === null || value === undefined
                      ? '—'
                      : `${Number(value).toFixed(1)}${ratioMode === 'PROFITABILITY' ? '%' : 'x'}`,
                    String(name),
                  ]}
                />
                <Legend
                  wrapperStyle={{ fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                />
                {basket.map((s, idx) => (
                  <Bar
                    key={s.ticker}
                    dataKey={s.ticker}
                    name={s.ticker}
                    fill={LINE_COLORS[idx % LINE_COLORS.length]}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={24}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Side-by-Side Institutional Benchmarking Matrix */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              Side-by-Side Institutional Benchmarking Matrix
            </h2>
            <SectorBadge sector={primaryStock.sector ?? 'Unclassified'} />
          </div>
          <span className="text-[11px] text-nv-ink-muted">
            Best metric per row highlighted in <span className="text-nv-positive font-semibold">Emerald ★</span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border">
                <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wider text-nv-ink-muted w-[210px]">
                  Institutional Metric
                </th>
                {basket.map((s, idx) => (
                  <th key={s.ticker} className="text-right px-4 py-2.5 min-w-[160px]">
                    <button
                      type="button"
                      onClick={() => onInspectStock(s.ticker)}
                      className="text-right cursor-pointer group inline-flex flex-col items-end"
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                        />
                        <span className="num text-xs font-bold text-nv-ink group-hover:text-nv-accent">
                          {s.ticker}
                        </span>
                      </div>
                      <div className="text-[11px] font-normal text-nv-ink-muted truncate max-w-[175px]">
                        {s.basicIndustry}
                      </div>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {matrixRows.map((row) => {
                const winners =
                  row.mode && row.extract && basket.length > 1
                    ? findBestPeerTickers(basket, row.extract, row.mode, row.isValid)
                    : new Set<string>();

                return (
                  <tr key={row.key} className="hover:bg-nv-surface-hover/60 transition-colors">
                    <td className="px-4 py-2.5 text-nv-ink-muted font-medium whitespace-nowrap">
                      {row.label}
                    </td>
                    {basket.map((s) => {
                      const isBest = winners.has(s.ticker);
                      return (
                        <td
                          key={s.ticker}
                          className={`px-4 py-2.5 text-right whitespace-nowrap ${
                            isBest ? 'bg-nv-positive/10' : ''
                          }`}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {row.render(s, isBest)}
                            {isBest && (
                              <span
                                className="text-[11px] text-nv-positive font-mono"
                                title="Best in peer group"
                                aria-label="Best in peer group"
                              >
                                ★
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
