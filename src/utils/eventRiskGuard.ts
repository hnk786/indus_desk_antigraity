export type EventRiskSeverity = 'HIGH' | 'MEDIUM';

export interface EventRiskBadge {
  kind: 'FNO_BAN' | 'EARNINGS' | 'EX_DIV';
  label: string;
  detail: string;
  severity: EventRiskSeverity;
}

const BAN_CACHE_KEY = 'indus_fno_ban_tickers_v1';

export function saveFnoBanListCache(tickers: string[]): void {
  try {
    localStorage.setItem(
      BAN_CACHE_KEY,
      JSON.stringify(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))
    );
  } catch {
    // Ignore storage errors
  }
}

export function isFnoBannedCached(ticker: string): boolean {
  try {
    const raw = localStorage.getItem(BAN_CACHE_KEY);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return false;
    return arr.includes(ticker.trim().toUpperCase());
  } catch {
    return false;
  }
}

export function getEventRiskBadges(params: {
  ticker: string;
  nextEarningsDate?: string | null;
  exDividendDate?: string | null;
  referenceDate?: Date;
}): EventRiskBadge[] {
  const { ticker, nextEarningsDate, exDividendDate, referenceDate = new Date() } = params;
  const badges: EventRiskBadge[] = [];

  if (isFnoBannedCached(ticker)) {
    badges.push({
      kind: 'FNO_BAN',
      label: 'F&O BAN',
      detail: `${ticker.toUpperCase()} is in NSE F&O Ban (MWPL > 95%) — no fresh F&O positions permitted.`,
      severity: 'HIGH',
    });
  }

  const todayMs = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  if (nextEarningsDate) {
    const parsed = Date.parse(nextEarningsDate);
    if (Number.isFinite(parsed)) {
      const diffDays = Math.round((parsed - todayMs) / 86400000);
      if (diffDays >= 0 && diffDays <= 3) {
        badges.push({
          kind: 'EARNINGS',
          label: diffDays === 0 ? 'RESULTS TODAY' : `EARNINGS ${diffDays}D`,
          detail: `Quarterly results due in ${diffDays} day(s) (${nextEarningsDate}) — elevated gap risk.`,
          severity: diffDays <= 1 ? 'HIGH' : 'MEDIUM',
        });
      }
    }
  }

  if (exDividendDate) {
    const parsed = Date.parse(exDividendDate);
    if (Number.isFinite(parsed)) {
      const diffDays = Math.round((parsed - todayMs) / 86400000);
      if (diffDays >= 0 && diffDays <= 1) {
        badges.push({
          kind: 'EX_DIV',
          label: diffDays === 0 ? 'EX-DIV TODAY' : 'EX-DIV TMRW',
          detail: `Ex-dividend date (${exDividendDate}) — price adjustment expected at open.`,
          severity: 'MEDIUM',
        });
      }
    }
  }

  return badges;
}
