/**
 * In-Memory Multi-Broker Data & Backfill Session Pool (VectorEdge)
 *
 * Holds active read-only/historical data credentials for the 3 zero-cost F&O
 * data brokers: UPSTOX, FYERS, and FIVEPAISA.
 * (Dhan is intentionally excluded because its free tier is Trading APIs only.)
 *
 * Security: strictly in-memory — secrets are never persisted to plaintext files
 * or returned from getPoolStatusSafe().
 */
import {
  brokerTrafficController,
  type ConfiguredBrokerCredential,
  type TrafficBrokerId,
} from './brokerTrafficController.ts';

export type PoolBrokerId = 'UPSTOX' | 'FYERS' | 'FIVEPAISA';

export const POOL_BROKER_IDS: readonly PoolBrokerId[] = ['UPSTOX', 'FYERS', 'FIVEPAISA'] as const;

export interface BrokerCapabilities {
  activeFutures: boolean;
  activeOptions: boolean;
  expiredOptions: boolean;
  expiredFutures: boolean;
}

export const POOL_BROKER_CAPABILITIES: Record<PoolBrokerId, BrokerCapabilities> = {
  UPSTOX: {
    activeFutures: true,
    activeOptions: true,
    expiredOptions: true,
    expiredFutures: true,
  },
  FYERS: {
    activeFutures: true,
    activeOptions: true,
    expiredOptions: false,
    expiredFutures: false,
  },
  FIVEPAISA: {
    activeFutures: true,
    activeOptions: true,
    expiredOptions: false,
    expiredFutures: false,
  },
};

export interface BrokerPoolSession {
  brokerId: PoolBrokerId;
  apiKey?: string;
  accessToken: string;
  clientId?: string;
  updatedAtIso: string;
  expiresAtMs: number | null;
  capabilities: BrokerCapabilities;
}

export interface BrokerPoolSafeEntry {
  brokerId: PoolBrokerId;
  connected: boolean;
  expired: boolean;
  updatedAtIso: string | null;
  expiresAtIso: string | null;
  capabilities: BrokerCapabilities;
  perMinuteBulkCap: number;
  maxConcurrentBulk: number;
  usedLastMinute: number;
  cooldownRemainingSec: number;
  http429Count: number;
  activeBulk: number;
}

export interface BrokerPoolStatusResponse {
  connectedCount: number;
  totalSupported: number;
  combinedBulkReqPerMin: number;
  combinedMaxConcurrentBulk: number;
  brokers: BrokerPoolSafeEntry[];
}

const pool = new Map<PoolBrokerId, BrokerPoolSession>();

function isPoolBrokerId(raw: unknown): raw is PoolBrokerId {
  const s = String(raw ?? '').trim().toUpperCase();
  return s === 'UPSTOX' || s === 'FYERS' || s === 'FIVEPAISA';
}

function cleanToken(raw?: string): string {
  return String(raw ?? '').replace(/^bearer\s+/i, '').trim();
}

/** Best-effort JWT `exp` claim decode without verifying signature or logging secrets. */
export function decodeJwtExpiryMs(token: string): number | null {
  try {
    const parts = cleanToken(token).split('.');
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { exp?: number };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp < 1e12 ? payload.exp * 1000 : payload.exp;
    }
    return null;
  } catch {
    return null;
  }
}

export function upsertBrokerSession(input: {
  brokerId: string;
  apiKey?: string;
  accessToken?: string;
  clientId?: string;
}): boolean {
  if (!isPoolBrokerId(input.brokerId)) return false;
  const token = cleanToken(input.accessToken);
  if (!token) return false;
  const id = input.brokerId;
  pool.set(id, {
    brokerId: id,
    apiKey: input.apiKey ? String(input.apiKey).trim() : undefined,
    accessToken: token,
    clientId: input.clientId ? String(input.clientId).trim() : undefined,
    updatedAtIso: new Date().toISOString(),
    expiresAtMs: decodeJwtExpiryMs(token),
    capabilities: { ...POOL_BROKER_CAPABILITIES[id] },
  });
  return true;
}

export function upsertManyBrokerSessions(
  entries: Array<{ brokerId: string; apiKey?: string; accessToken?: string; clientId?: string }>,
): number {
  let count = 0;
  for (const e of entries) {
    if (upsertBrokerSession(e)) count++;
  }
  return count;
}

export function removeBrokerSession(brokerId: string): boolean {
  if (!isPoolBrokerId(brokerId)) return false;
  return pool.delete(brokerId);
}

export function clearBrokerPoolForTest(): void {
  pool.clear();
}

export function getActiveBrokerPool(nowMs = Date.now()): ConfiguredBrokerCredential[] {
  const out: ConfiguredBrokerCredential[] = [];
  for (const id of POOL_BROKER_IDS) {
    const s = pool.get(id);
    if (!s || !s.accessToken) continue;
    if (s.expiresAtMs !== null && s.expiresAtMs <= nowMs) continue;
    out.push({
      brokerId: s.brokerId,
      apiKey: s.apiKey,
      accessToken: s.accessToken,
      clientId: s.clientId,
      isPrimary: id === 'UPSTOX',
    });
  }
  return out;
}

export function getEligibleBrokersForJob(opts: {
  isExpired: boolean;
  extra?: ConfiguredBrokerCredential[];
  preferredBrokerId?: TrafficBrokerId;
  nowMs?: number;
}): ConfiguredBrokerCredential[] {
  const nowMs = opts.nowMs ?? Date.now();
  const byId = new Map<PoolBrokerId, ConfiguredBrokerCredential>();

  for (const c of getActiveBrokerPool(nowMs)) {
    byId.set(c.brokerId as PoolBrokerId, c);
  }
  for (const c of opts.extra ?? []) {
    if (isPoolBrokerId(c.brokerId) && c.accessToken) {
      byId.set(c.brokerId, c);
    }
  }

  let eligible = Array.from(byId.values());
  if (opts.isExpired) {
    eligible = eligible.filter((c) => POOL_BROKER_CAPABILITIES[c.brokerId as PoolBrokerId]?.expiredOptions);
  }
  if (opts.preferredBrokerId && eligible.some((c) => c.brokerId === opts.preferredBrokerId)) {
    const pref = eligible.find((c) => c.brokerId === opts.preferredBrokerId)!;
    const rest = eligible.filter((c) => c.brokerId !== opts.preferredBrokerId);
    return [pref, ...rest];
  }
  return eligible;
}

export function getPoolStatusSafe(nowMs = Date.now()): BrokerPoolStatusResponse {
  const tc = brokerTrafficController.getStatus();
  const tcById = new Map(tc.brokers.map((b) => [b.brokerId, b]));
  let connectedCount = 0;
  let combinedBulkReqPerMin = 0;
  let combinedMaxConcurrentBulk = 0;

  const brokers: BrokerPoolSafeEntry[] = POOL_BROKER_IDS.map((id) => {
    const sess = pool.get(id) ?? null;
    const expired = Boolean(sess?.expiresAtMs !== null && sess?.expiresAtMs !== undefined && sess.expiresAtMs <= nowMs);
    const connected = Boolean(sess && sess.accessToken && !expired);
    const snap = tcById.get(id);
    const perMinuteBulkCap = id === 'UPSTOX' ? 30 : id === 'FIVEPAISA' ? 22 : 18;
    const maxConcurrentBulk = 2;

    if (connected) {
      connectedCount++;
      if ((snap?.cooldownRemainingSec ?? 0) === 0 && !snap?.softCapPaused) {
        combinedBulkReqPerMin += perMinuteBulkCap;
        combinedMaxConcurrentBulk += maxConcurrentBulk;
      }
    }

    return {
      brokerId: id,
      connected,
      expired,
      updatedAtIso: sess?.updatedAtIso ?? null,
      expiresAtIso: sess?.expiresAtMs ? new Date(sess.expiresAtMs).toISOString() : null,
      capabilities: { ...POOL_BROKER_CAPABILITIES[id] },
      perMinuteBulkCap,
      maxConcurrentBulk,
      usedLastMinute: snap?.usedLastMinute ?? 0,
      cooldownRemainingSec: snap?.cooldownRemainingSec ?? 0,
      http429Count: snap?.http429Count ?? 0,
      activeBulk: snap?.activeBulk ?? 0,
    };
  });

  return {
    connectedCount,
    totalSupported: POOL_BROKER_IDS.length,
    combinedBulkReqPerMin,
    combinedMaxConcurrentBulk,
    brokers,
  };
}
