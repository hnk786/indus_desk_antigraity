import type { StructuralChartPattern } from '../../utils/chartPatternEngine';
import { formatPatternDateShort } from '../../utils/patternPipeline';
import { hexToRgba } from './chartPhase1Helpers';

export interface RenderStructuralPatternsOnVelaParams {
  patterns: StructuralChartPattern[];
  focusedPatternId: string | null;
  latestTimestamp: number;
  isDark: boolean;
  addDrawing: (
    type: string,
    anchors: Array<{ time: number; price: number }>,
    props?: Record<string, unknown>
  ) => void;
}

/**
 * Renders one or more structural chart patterns onto a Vela chart instance
 * using Indus Desk's registered custom Vela drawings (zones, contours,
 * pivot anchors, collision-avoiding plated badges, and trade-plan levels).
 */
export function renderStructuralPatternsOnVela({
  patterns,
  focusedPatternId,
  latestTimestamp,
  isDark,
  addDrawing,
}: RenderStructuralPatternsOnVelaParams): void {
  if (!patterns || patterns.length === 0) return;

  const secondaryPalette = ['#A855F7', '#F59E0B', '#06B6D4', '#EC4899', '#10B981'];
  const effectiveFocusedId = focusedPatternId ?? patterns[0].id;

  // Paint secondary patterns first, focused pattern last so it stays crisply on top
  const orderedPatterns = [
    ...patterns.filter((p) => p.id !== effectiveFocusedId),
    ...patterns.filter((p) => p.id === effectiveFocusedId),
  ];

  orderedPatterns.forEach((pat, orderIdx) => {
    const isFocused = pat.id === effectiveFocusedId;
    const primaryColor =
      pat.polarity === 'BULLISH'
        ? '#38BDF8'
        : pat.polarity === 'BEARISH'
          ? '#F43F5E'
          : '#A855F7';
    const patColor = isFocused
      ? primaryColor
      : secondaryPalette[orderIdx % secondaryPalette.length];

    const zoneFill = hexToRgba(
      patColor,
      isFocused ? (isDark ? 0.14 : 0.11) : isDark ? 0.055 : 0.05
    );
    const zoneBorder = hexToRgba(patColor, isFocused ? 0.45 : 0.22);

    // 1. Shaded Pattern Zones (POLYGON / RECT / BAND)
    for (const zone of pat.zones ?? []) {
      if (zone.kind === 'RECT') {
        addDrawing(
          'indus.patternZone',
          [
            { time: zone.start.timestamp, price: zone.start.price },
            { time: zone.end.timestamp, price: zone.end.price },
          ],
          {
            mode: 'RECT',
            fillColor: zoneFill,
            strokeColor: zoneBorder,
            strokeWidth: isFocused ? 1 : 0.75,
            dash: isFocused ? 'solid' : 'dashed',
          }
        );
      } else if (zone.kind === 'BAND' && zone.upper.length >= 2 && zone.lower.length >= 2) {
        addDrawing(
          'indus.patternZone',
          [...zone.upper, ...zone.lower].map((pt) => ({
            time: pt.timestamp,
            price: pt.price,
          })),
          {
            mode: 'BAND',
            upperCount: zone.upper.length,
            fillColor: zoneFill,
          }
        );
      } else if (zone.kind === 'POLYGON' && zone.points.length >= 3) {
        addDrawing(
          'indus.patternZone',
          zone.points.map((pt) => ({ time: pt.timestamp, price: pt.price })),
          {
            mode: 'POLYGON',
            fillColor: zoneFill,
            strokeColor: isFocused ? hexToRgba(patColor, 0.3) : '',
            strokeWidth: 0.75,
            smooth: Boolean(zone.smooth),
          }
        );
      }
    }

    // 2. Structural Geometry Lines, Contours & Poles
    for (const line of pat.lines) {
      if (line.points.length < 2) continue;
      const lineColor =
        line.kind === 'SUPPORT'
          ? isFocused
            ? '#10B981'
            : hexToRgba('#10B981', 0.65)
          : line.kind === 'POLE'
            ? isFocused
              ? '#F59E0B'
              : hexToRgba('#F59E0B', 0.65)
            : isFocused
              ? patColor
              : hexToRgba(patColor, 0.7);
      const dash =
        line.kind === 'NECKLINE'
          ? 'dashed'
          : !isFocused
            ? line.kind === 'CONTOUR'
              ? 'dotted'
              : 'dashed'
            : 'solid';
      addDrawing(
        'indus.patternContour',
        line.points.map((pt) => ({ time: pt.timestamp, price: pt.price })),
        {
          strokeColor: lineColor,
          strokeWidth: isFocused ? (line.kind === 'CONTOUR' ? 1.8 : 2.1) : 1.15,
          dash,
          smooth: Boolean(line.smooth),
          opacity: isFocused ? 1 : 0.75,
        }
      );
    }

    // 3. Key Pivot Anchor Dots & Focused Labels
    if (pat.anchors && pat.anchors.length > 0) {
      addDrawing(
        'indus.patternAnchors',
        pat.anchors.map((a) => ({ time: a.timestamp, price: a.price })),
        {
          labels: pat.anchors.map((a) => a.label),
          roles: pat.anchors.map((a) => a.role),
          color: patColor,
          focused: isFocused,
        }
      );
    }

    // 4. Collision-Aware Plated Pattern Badge
    const badgePt = pat.badgeAnchor ?? pat.lines[0]?.points[0];
    if (badgePt) {
      const statusText =
        pat.status === 'BREAKOUT'
          ? 'BREAKOUT'
          : pat.status === 'NEAR_PIVOT'
            ? 'NEAR PIVOT'
            : 'FORMING';
      const formedLabel = pat.formedAtTs ? ` · ${formatPatternDateShort(pat.formedAtTs)}` : '';
      addDrawing(
        'indus.patternBadge',
        [{ time: badgePt.timestamp, price: badgePt.price }],
        {
          text: `${pat.label} · ${statusText} · ${pat.confidence}%${formedLabel}`,
          color: isDark ? '#F8FAFC' : '#0F172A',
          bgFill: isDark
            ? isFocused
              ? 'rgba(15, 23, 42, 0.92)'
              : 'rgba(15, 23, 42, 0.78)'
            : isFocused
              ? 'rgba(255, 255, 255, 0.94)'
              : 'rgba(255, 255, 255, 0.84)',
          borderColor: patColor,
          focused: isFocused,
          placement: 'ABOVE',
        }
      );
    }

    // 5. Focused Pattern Trade Plan Levels (Pivot, Target & Stop Loss)
    if (isFocused) {
      addDrawing('indus.dcfTargetLine', [{ time: latestTimestamp, price: pat.breakoutPrice }], {
        label: `${pat.label} Pivot ₹${pat.breakoutPrice.toFixed(1)} (${pat.confidence}%)`,
        color: patColor,
      });
      addDrawing('indus.dcfTargetLine', [{ time: latestTimestamp, price: pat.targetPrice }], {
        label: `Target ₹${pat.targetPrice.toFixed(1)} (${pat.rrRatio.toFixed(1)}x R:R)`,
        color: '#10B981',
      });
      addDrawing('indus.dcfTargetLine', [{ time: latestTimestamp, price: pat.stopLoss }], {
        label: `Pattern Stop ₹${pat.stopLoss.toFixed(1)}`,
        color: '#F43F5E',
      });
    }
  });
}
