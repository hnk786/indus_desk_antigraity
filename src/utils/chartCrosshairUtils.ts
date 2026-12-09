import type { ChartInterval } from '../types/market';
import { isIntradayChartInterval } from '../components/Charts/chartPhase2Helpers';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface IstTimestampParts {
  year: string;
  monthNum: string;
  monthShort: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

const istFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function getIstTimestampParts(timestampMs: number): IstTimestampParts {
  const parts = istFormatter.formatToParts(new Date(timestampMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  const monthIdx = Math.max(0, Math.min(11, Number(map.month || '1') - 1));
  const rawHour = map.hour || '00';
  return {
    year: map.year || '1970',
    monthNum: map.month || '01',
    monthShort: MONTHS_SHORT[monthIdx],
    day: map.day || '01',
    hour: rawHour === '24' ? '00' : rawHour.padStart(2, '0'),
    minute: (map.minute || '00').padStart(2, '0'),
    second: (map.second || '00').padStart(2, '0'),
  };
}

export type CrosshairTimeVariant = 'crosshair' | 'tooltip' | 'xAxis';

export function formatChartCrosshairTimestamp(
  timestampMs: number,
  interval: ChartInterval,
  variant: CrosshairTimeVariant = 'crosshair',
  xAxisTemplate?: string
): string {
  if (!Number.isFinite(timestampMs)) return '—';
  const p = getIstTimestampParts(timestampMs);

  if (variant === 'xAxis') {
    const tpl = xAxisTemplate || '';
    if (tpl === 'YYYY') return p.year;
    if (tpl === 'YYYY-MM') return `${p.monthShort} ${p.year}`;
    if (tpl === 'MM-DD') return `${p.day} ${p.monthShort}`;
    if (tpl === 'HH:mm:ss') return `${p.hour}:${p.minute}:${p.second}`;
    if (tpl === 'HH:mm') return `${p.hour}:${p.minute}`;
    if (tpl === 'MM-DD HH:mm') return `${p.day} ${p.monthShort} ${p.hour}:${p.minute}`;
    if (tpl === 'YYYY-MM-DD') return `${p.day} ${p.monthShort} ${p.year}`;
    return isIntradayChartInterval(interval)
      ? `${p.day} ${p.monthShort} ${p.hour}:${p.minute}`
      : `${p.day} ${p.monthShort} ${p.year}`;
  }

  if (interval === '1M') {
    return `${p.monthShort} ${p.year}`;
  }

  if (isIntradayChartInterval(interval)) {
    return variant === 'tooltip'
      ? `${p.day} ${p.monthShort} ${p.year} · ${p.hour}:${p.minute} IST`
      : `${p.day} ${p.monthShort} · ${p.hour}:${p.minute} IST`;
  }

  return `${p.day} ${p.monthShort} ${p.year}`;
}

export function clampCrosshairBarIndex(
  dataIndex: number | undefined | null,
  barCount: number
): number | null {
  if (typeof dataIndex !== 'number' || !Number.isFinite(dataIndex) || barCount <= 0) {
    return null;
  }
  return Math.max(0, Math.min(barCount - 1, Math.round(dataIndex)));
}

export interface CrosshairBadgeBoundsInput {
  anchorX: number;
  anchorY: number;
  containerWidth: number;
  containerHeight: number;
  badgeWidth?: number;
  badgeHeight?: number;
  yAxisReserveWidth?: number;
  xAxisReserveHeight?: number;
}

export interface CrosshairBadgePlacement {
  left: number;
  top: number;
  side: 'right' | 'left';
}

export function computeCrosshairBadgePosition({
  anchorX,
  anchorY,
  containerWidth,
  containerHeight,
  badgeWidth = 148,
  badgeHeight = 24,
  yAxisReserveWidth = 70,
  xAxisReserveHeight = 32,
}: CrosshairBadgeBoundsInput): CrosshairBadgePlacement {
  const safeMaxX = Math.max(8, containerWidth - yAxisReserveWidth - badgeWidth);
  const safeMaxY = Math.max(8, containerHeight - xAxisReserveHeight - badgeHeight);

  const offsetX = 12;
  const placeLeft = anchorX + offsetX + badgeWidth > containerWidth - yAxisReserveWidth;
  const rawLeft = placeLeft ? anchorX - badgeWidth - offsetX : anchorX + offsetX;
  const left = Math.round(Math.max(8, Math.min(safeMaxX, rawLeft)));

  // Keep badge below top-left legend zone (~50px) if cursor is near the top
  const offsetY = 10;
  const preferredTop = anchorY - badgeHeight - offsetY;
  const rawTop = preferredTop < 52 ? anchorY + offsetY + 6 : preferredTop;
  const top = Math.round(Math.max(8, Math.min(safeMaxY, rawTop)));

  return {
    left,
    top,
    side: placeLeft ? 'left' : 'right',
  };
}
