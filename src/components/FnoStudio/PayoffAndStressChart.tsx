import React, { useMemo, useState } from 'react';
import type { PayoffCurvePoint } from '../../utils/optionsPricingEngine';

interface PayoffAndStressChartProps {
  curve: PayoffCurvePoint[];
  spotPrice: number;
  stressedSpot: number;
  breakevens: number[];
  maxPainStrike?: number;
  expectedMove1Sigma: { lower: number; upper: number; movePct: number };
  spotShockPct: number;
  targetDteLabel: string;
}

function formatAxisInr(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}k`;
  return `${sign}₹${Math.round(val)}`;
}

export const PayoffAndStressChart: React.FC<PayoffAndStressChartProps> = ({
  curve,
  spotPrice,
  stressedSpot,
  breakevens,
  maxPainStrike,
  expectedMove1Sigma,
  spotShockPct,
  targetDteLabel,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 820;
  const height = 310;
  const pad = { top: 24, right: 24, bottom: 38, left: 66 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const geometry = useMemo(() => {
    if (curve.length < 2) return null;
    const minSpot = curve[0].spot;
    const maxSpot = curve[curve.length - 1].spot;
    const spotSpan = Math.max(1, maxSpot - minSpot);

    let minY = 0;
    let maxY = 0;
    for (const pt of curve) {
      minY = Math.min(minY, pt.expiryPnl, pt.targetPnl);
      maxY = Math.max(maxY, pt.expiryPnl, pt.targetPnl);
    }
    const rawSpan = Math.max(100, maxY - minY);
    minY -= rawSpan * 0.1;
    maxY += rawSpan * 0.1;
    const ySpan = maxY - minY;

    const toX = (s: number) => pad.left + ((s - minSpot) / spotSpan) * plotW;
    const toY = (v: number) => pad.top + ((maxY - v) / ySpan) * plotH;
    const zeroY = toY(0);

    const expiryPoints = curve.map((c) => ({ x: toX(c.spot), y: toY(c.expiryPnl), raw: c }));
    const targetPoints = curve.map((c) => ({ x: toX(c.spot), y: toY(c.targetPnl), raw: c }));

    const expiryLine = expiryPoints
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const targetLine = targetPoints
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    const expiryArea = `${expiryLine} L ${expiryPoints[expiryPoints.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${expiryPoints[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`;

    const yTicks = [maxY, maxY * 0.5, 0, minY * 0.5, minY].map((val) => ({
      val,
      y: toY(val),
    }));

    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const s = minSpot + spotSpan * frac;
      return { spot: s, x: toX(s) };
    });

    return {
      minSpot,
      maxSpot,
      minY,
      maxY,
      zeroY,
      toX,
      toY,
      expiryLine,
      targetLine,
      expiryArea,
      expiryPoints,
      targetPoints,
      yTicks,
      xTicks,
    };
  }, [curve, plotH, plotW]);

  if (!geometry) {
    return (
      <div className="h-[280px] flex items-center justify-center border border-dashed border-nv-border rounded-lg text-xs text-nv-ink-subtle">
        Add one or more CE, PE, FUT, or EQ legs to render the payoff and Greeks stress curve.
      </div>
    );
  }

  const hoverPt = hoverIdx !== null && curve[hoverIdx] ? curve[hoverIdx] : null;
  const hoverX = hoverPt ? geometry.toX(hoverPt.spot) : 0;

  const sigmaLowX = Math.max(pad.left, geometry.toX(expectedMove1Sigma.lower));
  const sigmaHighX = Math.min(width - pad.right, geometry.toX(expectedMove1Sigma.upper));
  const spotX = geometry.toX(spotPrice);
  const stressedX = geometry.toX(stressedSpot);
  const maxPainX =
    maxPainStrike && maxPainStrike >= geometry.minSpot && maxPainStrike <= geometry.maxSpot
      ? geometry.toX(maxPainStrike)
      : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    if (svgX < pad.left || svgX > width - pad.right) {
      setHoverIdx(null);
      return;
    }
    const frac = (svgX - pad.left) / plotW;
    const targetSpot = geometry.minSpot + frac * (geometry.maxSpot - geometry.minSpot);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < curve.length; i++) {
      const d = Math.abs(curve[i].spot - targetSpot);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const zeroFracPct = Math.max(
    0,
    Math.min(100, ((geometry.zeroY - pad.top) / Math.max(1, plotH)) * 100)
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted px-1">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-500 inline-block" />
            <span>Expiry Payoff</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-sky-400 inline-block" />
            <span>T+{targetDteLabel} / Stressed Curve</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-sky-500/15 border border-sky-500/30 inline-block" />
            <span className="num">1σ Band (±{expectedMove1Sigma.movePct.toFixed(1)}%)</span>
          </span>
        </div>

        {hoverPt ? (
          <div className="num flex items-center gap-3 font-medium text-nv-ink">
            <span>
              Spot: <strong>₹{hoverPt.spot.toLocaleString('en-IN')}</strong> (
              {(((hoverPt.spot - spotPrice) / Math.max(1, spotPrice)) * 100).toFixed(2)}%)
            </span>
            <span className={hoverPt.expiryPnl >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
              Expiry: {hoverPt.expiryPnl >= 0 ? '+' : ''}
              ₹{Math.round(hoverPt.expiryPnl).toLocaleString('en-IN')}
            </span>
            <span className={hoverPt.targetPnl >= 0 ? 'text-nv-info' : 'text-nv-warn'}>
              Current/Stressed: {hoverPt.targetPnl >= 0 ? '+' : ''}
              ₹{Math.round(hoverPt.targetPnl).toLocaleString('en-IN')}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-nv-ink-subtle">Hover curve to inspect exact spot &amp; P&amp;L</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto select-none bg-nv-canvas border border-nv-border rounded-lg"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label="Interactive F&O strategy payoff and Greeks stress chart"
      >
        <defs>
          <linearGradient id="nvPayoffFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
            <stop offset={`${zeroFracPct}%`} stopColor="#10b981" stopOpacity="0.04" />
            <stop offset={`${zeroFracPct}%`} stopColor="#ef4444" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0.28" />
          </linearGradient>
          <clipPath id="nvPlotClip">
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
        </defs>

        {/* 1-Sigma Expected Move Shaded Zone */}
        {sigmaHighX > sigmaLowX && (
          <rect
            x={sigmaLowX}
            y={pad.top}
            width={sigmaHighX - sigmaLowX}
            height={plotH}
            fill="rgba(56, 189, 248, 0.08)"
          />
        )}

        {/* Grid lines & Y-axis labels */}
        {geometry.yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={pad.left}
              y1={t.y}
              x2={width - pad.right}
              y2={t.y}
              stroke="currentColor"
              strokeOpacity={t.val === 0 ? 0.35 : 0.1}
              strokeDasharray={t.val === 0 ? undefined : '3 3'}
            />
            <text
              x={pad.left - 8}
              y={t.y + 3.5}
              textAnchor="end"
              fontSize="10"
              fill="currentColor"
              opacity={t.val === 0 ? 0.85 : 0.55}
              fontFamily="JetBrains Mono, monospace"
            >
              {formatAxisInr(t.val)}
            </text>
          </g>
        ))}

        {/* X-axis spot labels */}
        {geometry.xTicks.map((t, i) => (
          <text
            key={i}
            x={t.x}
            y={height - 12}
            textAnchor="middle"
            fontSize="10"
            fill="currentColor"
            opacity={0.6}
            fontFamily="JetBrains Mono, monospace"
          >
            {Math.round(t.spot).toLocaleString('en-IN')}
          </text>
        ))}

        {/* Expiry Payoff Fill & Line */}
        <g clipPath="url(#nvPlotClip)">
          <path d={geometry.expiryArea} fill="url(#nvPayoffFill)" />
          <path
            d={geometry.expiryLine}
            fill="none"
            stroke="#10b981"
            strokeWidth="2.2"
          />
          <path
            d={geometry.targetLine}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.9"
            strokeDasharray="5 4"
          />
        </g>

        {/* Current Spot vertical reference */}
        <line
          x1={spotX}
          y1={pad.top}
          x2={spotX}
          y2={pad.top + plotH}
          stroke="#94a3b8"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />
        <text
          x={spotX}
          y={pad.top - 7}
          textAnchor="middle"
          fontSize="10"
          fill="#94a3b8"
          fontFamily="JetBrains Mono, monospace"
        >
          Spot {Math.round(spotPrice).toLocaleString('en-IN')}
        </text>

        {/* Stressed Spot vertical reference */}
        {Math.abs(spotShockPct) > 0.05 && (
          <g>
            <line
              x1={stressedX}
              y1={pad.top}
              x2={stressedX}
              y2={pad.top + plotH}
              stroke="#f59e0b"
              strokeWidth="1.4"
              strokeDasharray="3 3"
            />
            <text
              x={stressedX}
              y={pad.top + 14}
              textAnchor="middle"
              fontSize="10"
              fill="#f59e0b"
              fontFamily="JetBrains Mono, monospace"
            >
              Shock {spotShockPct > 0 ? '+' : ''}{spotShockPct}%
            </text>
          </g>
        )}

        {/* Max Pain vertical marker */}
        {maxPainX !== null && (
          <g>
            <line
              x1={maxPainX}
              y1={pad.top}
              x2={maxPainX}
              y2={pad.top + plotH}
              stroke="#a78bfa"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          </g>
        )}

        {/* Breakeven dots */}
        {breakevens.map((be, idx) => {
          const bx = geometry.toX(be);
          if (bx < pad.left || bx > width - pad.right) return null;
          return (
            <g key={idx}>
              <circle cx={bx} cy={geometry.zeroY} r="4.5" fill="#10b981" stroke="#0f172a" strokeWidth="1.5" />
              <text
                x={bx}
                y={geometry.zeroY - 9}
                textAnchor="middle"
                fontSize="9.5"
                fill="#10b981"
                fontFamily="JetBrains Mono, monospace"
              >
                BE {Math.round(be)}
              </text>
            </g>
          );
        })}

        {/* Hover crosshair */}
        {hoverPt && (
          <g>
            <line
              x1={hoverX}
              y1={pad.top}
              x2={hoverX}
              y2={pad.top + plotH}
              stroke="#e2e8f0"
              strokeWidth="1"
              strokeOpacity="0.6"
            />
            <circle
              cx={hoverX}
              cy={geometry.toY(hoverPt.expiryPnl)}
              r="4"
              fill="#10b981"
            />
            <circle
              cx={hoverX}
              cy={geometry.toY(hoverPt.targetPnl)}
              r="4"
              fill="#38bdf8"
            />
          </g>
        )}
      </svg>
    </div>
  );
};
