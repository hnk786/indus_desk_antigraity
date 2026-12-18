export const IST_OFFSET_MS = 330 * 60_000;

/**
 * Official NSE equity / F&O weekday trading holidays (YYYY-MM-DD, IST).
 * Extend annually as NSE publishes holiday circulars.
 */
export const NSE_TRADING_HOLIDAYS = new Set<string>([
  // 2026
  '2026-01-26', // Republic Day
  '2026-03-03', // Holi
  '2026-03-26', // Shri Ram Navami
  '2026-03-31', // Shri Mahavir Jayanti
  '2026-04-03', // Good Friday
  '2026-04-14', // Dr. Baba Saheb Ambedkar Jayanti
  '2026-05-01', // Maharashtra Day
  '2026-05-28', // Bakri Id
  '2026-06-26', // Muharram
  '2026-09-14', // Ganesh Chaturthi
  '2026-10-02', // Mahatma Gandhi Jayanti
  '2026-10-20', // Dussehra
  '2026-11-10', // Diwali-Balipratipada
  '2026-11-24', // Prakash Gurpurb Sri Guru Nanak Dev
  '2026-12-25', // Christmas
  // 2027
  '2027-01-26', // Republic Day
  '2027-03-22', // Holi
  '2027-03-26', // Good Friday
  '2027-04-14', // Dr. Baba Saheb Ambedkar Jayanti
  '2027-05-01', // Maharashtra Day
  '2027-08-15', // Independence Day
  '2027-10-02', // Mahatma Gandhi Jayanti
  '2027-12-25', // Christmas
]);

export interface IstClockSnapshot {
  dateKey: string; // YYYY-MM-DD (IST)
  hhmm: number; // e.g. 915, 1530
  timeIst: string; // HH:MM IST
  slot15mIst: string; // HH:MM (floored 15m bucket)
  secInto15m: number;
  dayOfWeek: number; // 0=Sun .. 6=Sat
  isWeekday: boolean;
  isHoliday: boolean;
  isTradingWindowOpen: boolean; // 09:15 <= hhmm <= 15:30 on weekday non-holiday
  isOrbEntryWindow: boolean; // 09:15 <= hhmm <= 15:10 on weekday non-holiday
  isBtstEntryWindow: boolean; // 15:00 <= hhmm <= 15:28 on weekday non-holiday
  isBtstExitWindow: boolean; // 09:15 <= hhmm <= 09:45 on weekday non-holiday
}

export function getIstClockNow(nowMs = Date.now()): IstClockSnapshot {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hh = ist.getUTCHours();
  const min = ist.getUTCMinutes();
  const sec = ist.getUTCSeconds();
  const dayOfWeek = ist.getUTCDay();
  const dateKey = `${yyyy}-${mm}-${dd}`;
  const hhmm = hh * 100 + min;
  const bucketMin = Math.floor(min / 15) * 15;
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const isHoliday = NSE_TRADING_HOLIDAYS.has(dateKey);
  const openDay = isWeekday && !isHoliday;

  return {
    dateKey,
    hhmm,
    timeIst: `${String(hh).padStart(2, '0')}:${String(min).padStart(2, '0')} IST`,
    slot15mIst: `${String(hh).padStart(2, '0')}:${String(bucketMin).padStart(2, '0')}`,
    secInto15m: (min % 15) * 60 + sec,
    dayOfWeek,
    isWeekday,
    isHoliday,
    isTradingWindowOpen: openDay && hhmm >= 915 && hhmm <= 1530,
    isOrbEntryWindow: openDay && hhmm >= 915 && hhmm <= 1510,
    isBtstEntryWindow: openDay && hhmm >= 1500 && hhmm <= 1528,
    isBtstExitWindow: openDay && hhmm >= 915 && hhmm <= 945,
  };
}

export function toIstDateKey(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return getIstClockNow().dateKey;
  return getIstClockNow(ms).dateKey;
}

export function isTradeInitiationAllowedIst(nowMs = Date.now()): boolean {
  return getIstClockNow(nowMs).isTradingWindowOpen;
}

export function isBtstEntryWindowIst(nowMs = Date.now()): boolean {
  return getIstClockNow(nowMs).isBtstEntryWindow;
}

export function isBtstExitWindowIst(nowMs = Date.now()): boolean {
  return getIstClockNow(nowMs).isBtstExitWindow;
}

export function getTradeWindowBlockReason(nowMs = Date.now()): string {
  const c = getIstClockNow(nowMs);
  if (!c.isWeekday) return `Blocked: NSE/BSE closed on weekend (${c.dateKey} ${c.timeIst}).`;
  if (c.isHoliday) return `Blocked: NSE trading holiday (${c.dateKey}).`;
  return `Blocked: Outside trading window 09:15–15:30 IST (now ${c.timeIst}).`;
}
