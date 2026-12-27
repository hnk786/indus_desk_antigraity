import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface ParsedUserAgent {
  os: string;
  osVersion: string;
  browser: string;
  deviceType: 'DESKTOP' | 'TABLET' | 'MOBILE';
}

export interface GeoLocation {
  country: string;
  region: string;
  city: string;
  source: 'HEADERS' | 'CACHE' | 'GEOIP' | 'LOCAL';
}

export type IstSessionPhase =
  | 'PRE_MARKET'
  | 'OPEN_RUSH'
  | 'MID_DAY'
  | 'CLOSING_RUSH'
  | 'POST_MARKET';

export function parseUserAgent(
  uaRaw: string | undefined | null,
  secChPlatform?: string | undefined | null
): ParsedUserAgent {
  const ua = (uaRaw ?? '').trim();
  const ch = (secChPlatform ?? '').replace(/["']/g, '').trim().toLowerCase();

  // Device type
  let deviceType: ParsedUserAgent['deviceType'] = 'DESKTOP';
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
    deviceType = 'TABLET';
  } else if (/mobi|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) {
    deviceType = 'MOBILE';
  }

  // OS & version
  let os = 'Unknown';
  let osVersion = '';
  if (/windows nt/i.test(ua) || ch === 'windows') {
    os = 'Windows';
    const m = ua.match(/Windows NT\s+([\d.]+)/i);
    if (m?.[1]) {
      const v = m[1];
      osVersion = v === '10.0' ? '10/11' : v === '6.3' ? '8.1' : v === '6.1' ? '7' : v;
    }
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    os = 'iOS';
    const m = ua.match(/OS\s+(\d+[_\d]*)/i);
    if (m?.[1]) osVersion = m[1].replace(/_/g, '.');
  } else if (/android/i.test(ua) || ch === 'android') {
    os = 'Android';
    const m = ua.match(/Android\s+([\d.]+)/i);
    if (m?.[1]) osVersion = m[1];
  } else if (/cros/i.test(ua) || ch === 'chrome os') {
    os = 'ChromeOS';
  } else if (/mac os x|macintosh/i.test(ua) || ch === 'macos') {
    os = 'macOS';
    const m = ua.match(/Mac OS X\s+(\d+[_\d.]*)/i);
    if (m?.[1]) osVersion = m[1].replace(/_/g, '.');
  } else if (/linux/i.test(ua) || ch === 'linux') {
    os = 'Linux';
  }

  // Browser (order matters: Edge/Opera/Brave tokens include Chrome/Safari)
  let browser = 'Other';
  if (/edg\/|edga\/|edgios\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser\//i.test(ua)) browser = 'Samsung';
  else if (/brave\//i.test(ua)) browser = 'Brave';
  else if (/firefox\/|fxios\//i.test(ua)) browser = 'Firefox';
  else if (/chrome\/|crios\//i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua)) browser = 'Safari';

  return { os, osVersion, browser, deviceType };
}

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallbackRemote?: string | undefined
): string {
  const pick = (name: string): string => {
    const v = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(v)) return (v[0] ?? '').trim();
    return (v ?? '').trim();
  };
  const cf = pick('cf-connecting-ip');
  if (cf) return cf;
  const xff = pick('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() || '';
  const xReal = pick('x-real-ip');
  if (xReal) return xReal;
  return (fallbackRemote ?? '').replace(/^::ffff:/, '').trim();
}

export function isPrivateOrLocalIp(ipRaw: string): boolean {
  const ip = ipRaw.replace(/^::ffff:/, '').trim().toLowerCase();
  if (!ip || ip === '::1' || ip === 'localhost' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  const m172 = ip.match(/^172\.(\d+)\./);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  return false;
}

export function hashIpForAnalytics(ip: string, salt = 'vectoredge-dpdp-v1'): string {
  if (!ip) return 'unknown';
  return crypto.createHash('sha256').update(`${salt}:${ip.trim()}`).digest('hex').slice(0, 16);
}

export function extractGeoFromHeaders(
  headers: Record<string, string | string[] | undefined>
): GeoLocation | null {
  const pick = (names: string[]): string => {
    for (const name of names) {
      const v = headers[name] ?? headers[name.toLowerCase()];
      const raw = Array.isArray(v) ? v[0] : v;
      if (raw && raw.trim()) {
        try {
          return decodeURIComponent(raw.trim());
        } catch {
          return raw.trim();
        }
      }
    }
    return '';
  };

  const country = pick(['cf-ipcountry', 'x-vercel-ip-country', 'x-geo-country']);
  const region = pick(['cf-region', 'x-vercel-ip-country-region', 'x-geo-region']);
  const city = pick(['cf-ipcity', 'x-vercel-ip-city', 'x-geo-city']);
  if (!country && !city) return null;
  return {
    country: country || 'Unknown',
    region: region || '',
    city: city || 'Unknown',
    source: 'HEADERS',
  };
}

export async function resolveGeoLocation(
  headers: Record<string, string | string[] | undefined>,
  fallbackRemote: string | undefined,
  db: DatabaseSync,
  opts: { allowRemoteLookup?: boolean; nowMs?: number } = {}
): Promise<{ geo: GeoLocation; ipHash: string }> {
  const ip = extractClientIp(headers, fallbackRemote);
  const ipHash = hashIpForAnalytics(ip);

  // 1. Reverse-proxy headers (Cloudflare, Vercel, Nginx GeoIP)
  const fromHeaders = extractGeoFromHeaders(headers);
  if (fromHeaders) return { geo: fromHeaders, ipHash };

  // 2. Localhost / private LAN -> honest label, zero fake cities
  if (isPrivateOrLocalIp(ip)) {
    return {
      geo: { country: 'Local / Dev', region: 'LAN', city: 'Localhost', source: 'LOCAL' },
      ipHash,
    };
  }

  // 3. Cached GeoIP lookup (24h SQLite cache)
  const nowMs = opts.nowMs ?? Date.now();
  const cached = db
    .prepare('SELECT country, region, city, expires_at FROM geoip_cache WHERE ip_hash = ?')
    .get(ipHash) as { country?: string; region?: string; city?: string; expires_at?: string } | undefined;
  if (cached?.expires_at && Date.parse(cached.expires_at) > nowMs) {
    return {
      geo: {
        country: cached.country || 'Unknown',
        region: cached.region || '',
        city: cached.city || 'Unknown',
        source: 'CACHE',
      },
      ipHash,
    };
  }

  // 4. Optional non-blocking public GeoIP fetch (public IPs only)
  if (opts.allowRemoteLookup !== false) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          success?: boolean;
          country?: string;
          region?: string;
          city?: string;
        };
        if (data.success && data.country) {
          const geo: GeoLocation = {
            country: data.country,
            region: data.region || '',
            city: data.city || 'Unknown',
            source: 'GEOIP',
          };
          const expIso = new Date(nowMs + 24 * 3600_000).toISOString();
          db.prepare(
            `INSERT INTO geoip_cache (ip_hash, country, region, city, expires_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(ip_hash) DO UPDATE SET country = excluded.country, region = excluded.region, city = excluded.city, expires_at = excluded.expires_at`
          ).run(ipHash, geo.country, geo.region, geo.city, expIso);
          return { geo, ipHash };
        }
      }
    } catch {
      // swallow cleanly; never block user requests for GeoIP
    }
  }

  return {
    geo: { country: 'Unknown', region: '', city: 'Unknown', source: 'LOCAL' },
    ipHash,
  };
}

export function getIstDateAndHour(nowMs = Date.now()): { istDate: string; istHour: number; istMinute: number; isWeekend: boolean } {
  const ist = new Date(nowMs + 5.5 * 3600_000);
  const istDate = ist.toISOString().slice(0, 10);
  const istHour = ist.getUTCHours();
  const istMinute = ist.getUTCMinutes();
  const day = ist.getUTCDay();
  return { istDate, istHour, istMinute, isWeekend: day === 0 || day === 6 };
}

export function classifyIstSessionPhase(
  istHour: number,
  istMinute: number,
  isWeekend: boolean
): IstSessionPhase {
  if (isWeekend) return 'POST_MARKET';
  const totalMin = istHour * 60 + istMinute;
  if (totalMin >= 480 && totalMin < 555) return 'PRE_MARKET'; // 08:00 - 09:15
  if (totalMin >= 555 && totalMin < 630) return 'OPEN_RUSH'; // 09:15 - 10:30
  if (totalMin >= 630 && totalMin < 870) return 'MID_DAY'; // 10:30 - 14:30
  if (totalMin >= 870 && totalMin < 930) return 'CLOSING_RUSH'; // 14:30 - 15:30
  return 'POST_MARKET';
}

export function sanitizeSectionId(raw: unknown): string {
  const clean = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return clean.slice(0, 40) || 'unknown';
}

export function sanitizeEventName(raw: unknown): string {
  const clean = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  return clean.slice(0, 48) || 'UNKNOWN';
}

export function sanitizeErrorMessage(raw: unknown): string {
  return String(raw ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|key|secret|password)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

export function clampActiveSeconds(raw: unknown, maxDeltaSec = 120): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(maxDeltaSec, Math.round(n));
}

export function extractReferrerHost(referrer: unknown): string | null {
  const raw = String(referrer ?? '').trim();
  if (!raw) return null;
  try {
    return new URL(raw).hostname.replace(/^www\./, '').toLowerCase().slice(0, 80);
  } catch {
    return raw.slice(0, 80);
  }
}
