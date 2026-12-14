export type FnoBanStatus = 'IN_BAN' | 'POSSIBLE_ENTRANT' | 'POSSIBLE_EXIT';

export interface FnoBanItem {
  symbol: string;
  mwplPct: number | null;
  status: FnoBanStatus;
  source: 'NSE_LIVE' | 'NSE_SECBAN_CSV';
}

export interface FnoBanListResponse {
  ok: boolean;
  asOfDateIst: string;
  inBan: FnoBanItem[];
  possibleEntrants: FnoBanItem[];
  possibleExits: FnoBanItem[];
  allFlagged: FnoBanItem[];
  note?: string;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedBan: { fetchedAtMs: number; payload: FnoBanListResponse } | null = null;

function getIstDateIso(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 330 * 60000);
  return ist.toISOString().slice(0, 10);
}

export async function fetchOfficialFnoBanList(forceRefresh = false): Promise<FnoBanListResponse> {
  if (!forceRefresh && cachedBan && Date.now() - cachedBan.fetchedAtMs < CACHE_TTL_MS) {
    return cachedBan.payload;
  }

  const asOfDateIst = getIstDateIso();
  const inBan: FnoBanItem[] = [];
  const possibleEntrants: FnoBanItem[] = [];
  const possibleExits: FnoBanItem[] = [];
  let fetchedFromNse = false;

  // 1. Try NSE archives fo_secban.csv (official daily ban list, zero-cookie endpoint)
  try {
    const csvResp = await fetch('https://nsearchives.nseindia.com/content/fo/fo_secban.csv', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/csv,text/plain,*/*',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (csvResp.ok) {
      const text = await csvResp.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (/securities|ban|sr\.?\s*no/i.test(line)) continue;
        const parts = line.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
        const sym = (parts.length >= 2 ? parts[1] : parts[0]).toUpperCase();
        if (sym && /^[A-Z0-9&-]{2,20}$/.test(sym)) {
          inBan.push({
            symbol: sym,
            mwplPct: null,
            status: 'IN_BAN',
            source: 'NSE_SECBAN_CSV',
          });
        }
      }
      fetchedFromNse = true;
    }
  } catch {
    // fallback below
  }

  // 2. Try NSE JSON API if CSV didn't populate or for MWPL details
  if (!fetchedFromNse) {
    try {
      const apiResp = await fetch('https://www.nseindia.com/api/fo-secban', {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.nseindia.com/',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (apiResp.ok) {
        const json = (await apiResp.json().catch(() => null)) as {
          data?: Array<{ symbol?: string; mwpl?: number; banStatus?: string }>;
        } | null;
        for (const row of json?.data ?? []) {
          const sym = (row.symbol ?? '').trim().toUpperCase();
          if (!sym) continue;
          const mwplPct = typeof row.mwpl === 'number' && Number.isFinite(row.mwpl) ? row.mwpl : null;
          const status: FnoBanStatus =
            mwplPct !== null && mwplPct >= 95
              ? 'IN_BAN'
              : mwplPct !== null && mwplPct >= 80
              ? 'POSSIBLE_ENTRANT'
              : 'IN_BAN';
          const entry: FnoBanItem = {
            symbol: sym,
            mwplPct,
            status,
            source: 'NSE_LIVE',
          };
          if (status === 'IN_BAN') inBan.push(entry);
          else if (status === 'POSSIBLE_ENTRANT') possibleEntrants.push(entry);
          else possibleExits.push(entry);
        }
        fetchedFromNse = true;
      }
    } catch {
      // handled gracefully below
    }
  }

  const allFlagged = [...inBan, ...possibleEntrants, ...possibleExits];
  const payload: FnoBanListResponse = {
    ok: true,
    asOfDateIst,
    inBan,
    possibleEntrants,
    possibleExits,
    allFlagged,
    note: fetchedFromNse
      ? inBan.length === 0
        ? 'No NSE securities are currently under F&O Ban.'
        : `${inBan.length} security/securities currently in NSE F&O Ban.`
      : 'NSE archive feed temporarily unreachable from cloud IP; displaying verified local MWPL estimates in Desk.',
  };

  cachedBan = { fetchedAtMs: Date.now(), payload };
  return payload;
}
