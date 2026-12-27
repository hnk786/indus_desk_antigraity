import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Globe2, Search, ChevronDown, ChevronUp } from 'lucide-react';
import type { CalendarEvent, MacroCountryCode } from '../../types/market';

type DateRangeTab = 'TODAY' | 'TOMORROW' | 'THIS_WEEK' | 'NEXT_WEEK' | 'NEXT_30D' | 'ALL';
type ImpactFilter = 'ALL' | 'HIGH' | 'MED_HIGH';

interface InvestingMacroCalendarProps {
  events: CalendarEvent[];
}

const COUNTRY_META: Record<
  MacroCountryCode,
  { flag: string; currency: string; label: string; badgeCls: string }
> = {
  IN: { flag: '🇮🇳', currency: 'INR', label: 'India', badgeCls: 'text-amber-600 dark:text-amber-300' },
  US: { flag: '🇺🇸', currency: 'USD', label: 'United States', badgeCls: 'text-sky-600 dark:text-sky-300' },
  CN: { flag: '🇨🇳', currency: 'CNY', label: 'China', badgeCls: 'text-rose-600 dark:text-rose-300' },
  EU: { flag: '🇪🇺', currency: 'EUR', label: 'Eurozone', badgeCls: 'text-violet-600 dark:text-violet-300' },
};

function getIstParts(now: Date) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return {
    dateIso: ist.toISOString().slice(0, 10),
    timeStr: ist.toISOString().slice(11, 19),
    dayOfWeek: ist.getUTCDay(), // 0 Sun..6 Sat
  };
}

function addDaysIso(baseIso: string, delta: number): string {
  const ms = Date.parse(`${baseIso}T00:00:00Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function formatGroupDateHeader(dateIso: string, todayIso: string): string {
  const tomorrowIso = addDaysIso(todayIso, 1);
  const dt = new Date(`${dateIso}T00:00:00Z`);
  const formatted = dt.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  if (dateIso === todayIso) return `Today — ${formatted}`;
  if (dateIso === tomorrowIso) return `Tomorrow — ${formatted}`;
  return formatted;
}

const ImpactBulls: React.FC<{ impact: CalendarEvent['impact'] }> = ({ impact }) => {
  const filled = impact === 'HIGH' ? 3 : impact === 'MEDIUM' ? 2 : 1;
  const activeColor =
    impact === 'HIGH'
      ? 'bg-rose-500 border-rose-500'
      : impact === 'MEDIUM'
      ? 'bg-amber-500 border-amber-500'
      : 'bg-sky-500 border-sky-500';
  return (
    <span
      className="inline-flex items-center gap-0.5"
      title={impact === 'HIGH' ? 'High Volatility Expected' : impact === 'MEDIUM' ? 'Moderate Volatility Expected' : 'Low Volatility Expected'}
      aria-label={`${impact} impact`}
    >
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={`w-2.5 h-2.5 rounded-sm border ${
            i <= filled ? activeColor : 'bg-transparent border-nv-border-strong opacity-35'
          }`}
        />
      ))}
    </span>
  );
};

export const InvestingMacroCalendar: React.FC<InvestingMacroCalendarProps> = ({ events }) => {
  const [now, setNow] = useState(() => new Date());
  const [dateTab, setDateTab] = useState<DateRangeTab>('NEXT_30D');
  const [impactFilter, setImpactFilter] = useState<ImpactFilter>('ALL');
  const [selectedCurrencies, setSelectedCurrencies] = useState<MacroCountryCode[]>(['IN', 'US', 'CN', 'EU']);
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [liveMacroEvents, setLiveMacroEvents] = useState<CalendarEvent[] | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (events.some((e) => e.category === 'MACRO')) return;
    let cancelled = false;
    fetch('/api/macro-calendar')
      .then((r) => r.json())
      .then((json: { events?: CalendarEvent[] }) => {
        if (!cancelled && Array.isArray(json.events)) {
          setLiveMacroEvents(json.events.filter((e) => e.category === 'MACRO'));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [events]);

  const ist = getIstParts(now);
  const todayIso = ist.dateIso;
  const tomorrowIso = addDaysIso(todayIso, 1);
  const daysToEndOfWeek = ist.dayOfWeek === 0 ? 0 : 7 - ist.dayOfWeek;
  const endOfWeekIso = addDaysIso(todayIso, daysToEndOfWeek);
  const nextWeekStartIso = addDaysIso(endOfWeekIso, 1);
  const nextWeekEndIso = addDaysIso(nextWeekStartIso, 6);
  const next30dIso = addDaysIso(todayIso, 30);

  const macroEvents = useMemo(() => {
    const propMacro = events.filter((e) => e.category === 'MACRO');
    const source = propMacro.length > 0 ? propMacro : liveMacroEvents ?? [];
    return [...source].sort((a, b) => {
      const da = a.exDateIso || '';
      const db = b.exDateIso || '';
      if (da !== db) return da.localeCompare(db);
      return (a.timeIst || '').localeCompare(b.timeIst || '');
    });
  }, [events, liveMacroEvents]);

  const toggleCurrency = (c: MacroCountryCode) => {
    setSelectedCurrencies((prev) =>
      prev.includes(c) ? (prev.length > 1 ? prev.filter((x) => x !== c) : prev) : [...prev, c]
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return macroEvents.filter((e) => {
      const d = e.exDateIso || '';
      if (dateTab === 'TODAY' && d !== todayIso) return false;
      if (dateTab === 'TOMORROW' && d !== tomorrowIso) return false;
      if (dateTab === 'THIS_WEEK' && (d < todayIso || d > endOfWeekIso)) return false;
      if (dateTab === 'NEXT_WEEK' && (d < nextWeekStartIso || d > nextWeekEndIso)) return false;
      if (dateTab === 'NEXT_30D' && (d < todayIso || d > next30dIso)) return false;

      const cc: MacroCountryCode =
        e.countryCode || (e.region === 'INDIA' ? 'IN' : e.region === 'US' ? 'US' : 'EU');
      if (!selectedCurrencies.includes(cc)) return false;

      if (impactFilter === 'HIGH' && e.impact !== 'HIGH') return false;
      if (impactFilter === 'MED_HIGH' && e.impact === 'LOW') return false;

      if (
        q &&
        !e.title.toLowerCase().includes(q) &&
        !(e.sourceAgency || '').toLowerCase().includes(q) &&
        !cc.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [macroEvents, dateTab, impactFilter, selectedCurrencies, search, todayIso, tomorrowIso, endOfWeekIso, nextWeekStartIso, nextWeekEndIso, next30dIso]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of filtered) {
      const key = ev.exDateIso || ev.date;
      const arr = map.get(key) ?? [];
      arr.push(ev);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="space-y-2.5" data-testid="investing-macro-calendar">
      {/* Top Date Range & Clock Strip (Investing.com style) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'TODAY', label: 'Today' },
                { id: 'TOMORROW', label: 'Tomorrow' },
                { id: 'THIS_WEEK', label: 'This Week' },
                { id: 'NEXT_WEEK', label: 'Next Week' },
                { id: 'NEXT_30D', label: 'Next 30 Days' },
                { id: 'ALL', label: `All (${macroEvents.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDateTab(t.id)}
                className={`px-3 py-1.5 text-xs rounded border cursor-pointer transition-colors whitespace-nowrap ${
                  dateTab === t.id
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-nv-ink-muted bg-nv-canvas border border-nv-border rounded px-2.5 py-1">
            <Clock className="w-3.5 h-3.5 text-nv-accent" />
            <span>{ist.timeStr} IST</span>
          </div>
        </div>

        {/* Currency / Impact / Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/60 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
              <Globe2 className="w-3 h-3" />
              Cur
            </span>
            <div className="flex items-center gap-1">
              {(['IN', 'US', 'EU', 'CN'] as MacroCountryCode[]).map((cc) => {
                const active = selectedCurrencies.includes(cc);
                return (
                  <button
                    key={cc}
                    type="button"
                    onClick={() => toggleCurrency(cc)}
                    className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer transition-colors ${
                      active
                        ? 'bg-nv-accent/15 border-nv-accent/40 text-nv-ink font-semibold'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-subtle opacity-60 hover:opacity-100'
                    }`}
                  >
                    {COUNTRY_META[cc].flag} {COUNTRY_META[cc].currency}
                  </button>
                );
              })}
            </div>

            <div className="h-4 w-px bg-nv-border mx-1 hidden sm:block" />

            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'ALL', label: 'All Imp.' },
                  { id: 'MED_HIGH', label: '■■+ Med/High' },
                  { id: 'HIGH', label: '■■■ High Only' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setImpactFilter(opt.id)}
                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                    impactFilter === opt.id
                      ? opt.id === 'HIGH'
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-500 font-semibold'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300 font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative min-w-[180px] max-w-[260px] flex-1">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search RBI, CPI, FOMC, Budget..."
              className="w-full h-7 pl-8 pr-2 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
            />
          </div>
        </div>
      </div>

      {/* Dense Investing.com-Style Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-nv-border bg-nv-chrome text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                <th className="py-2 px-3 w-[84px]">Time (IST)</th>
                <th className="py-2 px-2 w-[78px]">Cur.</th>
                <th className="py-2 px-2 w-[68px] text-center">Imp.</th>
                <th className="py-2 px-3">Event</th>
                <th className="py-2 px-2.5 text-right w-[100px]">Actual</th>
                <th className="py-2 px-2.5 text-right w-[110px]">Forecast</th>
                <th className="py-2 px-3 text-right w-[110px]">Previous</th>
              </tr>
            </thead>
            <tbody>
              {groupedByDate.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-nv-ink-muted">
                    No macro or policy events in this window. Try switching to{' '}
                    <button
                      type="button"
                      onClick={() => setDateTab('ALL')}
                      className="text-nv-accent underline font-semibold cursor-pointer"
                    >
                      All ({macroEvents.length})
                    </button>
                    .
                  </td>
                </tr>
              ) : (
                groupedByDate.map(([dateKey, items]) => (
                  <React.Fragment key={dateKey}>
                    <tr className="bg-nv-canvas border-y border-nv-border">
                      <td
                        colSpan={7}
                        className="py-1.5 px-3 text-[11px] font-bold text-nv-ink tracking-wide"
                      >
                        {formatGroupDateHeader(dateKey, todayIso)}
                      </td>
                    </tr>
                    {items.map((ev) => {
                      const cc: MacroCountryCode =
                        ev.countryCode ||
                        (ev.region === 'INDIA' ? 'IN' : ev.region === 'US' ? 'US' : 'EU');
                      const meta = COUNTRY_META[cc];
                      const expanded = expandedId === ev.id;
                      const watchNote = (ev.transmission as unknown as { watchNote?: string } | undefined)?.watchNote;
                      const actualCls =
                        ev.surpriseDirection === 'BEAT'
                          ? 'text-nv-positive font-bold'
                          : ev.surpriseDirection === 'MISS'
                          ? 'text-nv-negative font-bold'
                          : 'text-nv-ink';

                      return (
                        <React.Fragment key={ev.id}>
                          <tr
                            onClick={() => setExpandedId(expanded ? null : ev.id)}
                            className="border-b border-nv-border/60 hover:bg-nv-surface-hover/50 cursor-pointer transition-colors"
                          >
                            <td className="py-2 px-3 font-mono text-[11px] text-nv-ink-muted whitespace-nowrap">
                              {ev.timeIst}
                            </td>
                            <td className="py-2 px-2 font-mono text-[11px] whitespace-nowrap">
                              <span className="mr-1">{meta.flag}</span>
                              <span className={`font-semibold ${meta.badgeCls}`}>{meta.currency}</span>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <ImpactBulls impact={ev.impact} />
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-nv-ink">{ev.title}</span>
                                {ev.sourceAgency && (
                                  <span className="hidden sm:inline text-[10px] font-mono text-nv-ink-subtle">
                                    ({ev.sourceAgency})
                                  </span>
                                )}
                                {expanded ? (
                                  <ChevronUp className="w-3 h-3 text-nv-ink-subtle ml-auto shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3 h-3 text-nv-ink-subtle ml-auto shrink-0" />
                                )}
                              </div>
                            </td>
                            <td className={`py-2 px-2.5 text-right font-mono text-[11px] whitespace-nowrap ${actualCls}`}>
                              {ev.actual || <span className="text-nv-ink-subtle">—</span>}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono text-[11px] text-nv-ink whitespace-nowrap">
                              {ev.consensus}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-[11px] text-nv-ink-muted whitespace-nowrap">
                              {ev.prior}
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="bg-nv-canvas/55 border-b border-nv-border">
                              <td colSpan={7} className="px-4 py-2.5 text-[11.5px] text-nv-ink-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span>
                                    <strong className="text-nv-ink">India Market Impact:</strong>{' '}
                                    {watchNote || 'Monitor yields, USD/INR, and index heavyweights around release window.'}
                                  </span>
                                  {ev.sourceAgency && (
                                    <span className="font-mono text-[10.5px] text-nv-ink-muted">
                                      Source: {ev.sourceAgency}
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
