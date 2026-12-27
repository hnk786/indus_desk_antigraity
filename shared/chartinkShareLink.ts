import type { ChartinkGroup, ChartinkUniverse } from './chartinkRuleTypes.ts';

export interface SharedChartinkPayload {
  name: string;
  universe: ChartinkUniverse;
  group: ChartinkGroup;
}

const VALID_UNIVERSES = new Set<ChartinkUniverse>(['FNO', 'NIFTY_50', 'NIFTY_500', 'ALL']);
const MAX_SHARE_BYTES = 12_000;

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(b64url: string): string {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeChartinkShareParam(payload: SharedChartinkPayload): string {
  const clean: SharedChartinkPayload = {
    name: String(payload.name || 'Shared Scan').trim().slice(0, 80),
    universe: VALID_UNIVERSES.has(payload.universe) ? payload.universe : 'FNO',
    group: payload.group,
  };
  const json = JSON.stringify(clean);
  if (json.length > MAX_SHARE_BYTES) {
    throw new Error('Scan rule is too large to encode in a share link.');
  }
  return utf8ToBase64Url(json);
}

export function decodeChartinkShareParam(param: string | null | undefined): SharedChartinkPayload | null {
  if (!param || typeof param !== 'string' || param.length > MAX_SHARE_BYTES * 2) return null;
  try {
    const raw = base64UrlToUtf8(param.trim());
    if (raw.length > MAX_SHARE_BYTES) return null;
    const parsed = JSON.parse(raw) as Partial<SharedChartinkPayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.group || parsed.group.type !== 'group' || !Array.isArray(parsed.group.children)) {
      return null;
    }
    const universe: ChartinkUniverse =
      parsed.universe && VALID_UNIVERSES.has(parsed.universe) ? parsed.universe : 'FNO';
    return {
      name: String(parsed.name || 'Shared Scan').trim().slice(0, 80),
      universe,
      group: parsed.group,
    };
  } catch {
    return null;
  }
}

export function buildChartinkShareUrl(origin: string, payload: SharedChartinkPayload): string {
  const encoded = encodeChartinkShareParam(payload);
  const url = new URL(origin);
  url.searchParams.set('section', 'no-code-lab');
  url.searchParams.set('scan', encoded);
  return url.toString();
}
