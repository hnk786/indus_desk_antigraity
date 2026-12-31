import type { NextFunction, Response } from 'express';
import { hasTierAtLeast, type PlanTier } from '../../shared/subscriptionPlans.ts';
import {
  CLIENT_DATA_QUOTAS,
  getApiUsageToday,
  lookupActiveApiKey,
  type ClientDataQuota,
} from '../db/clientDataDb.ts';
import { emitAlert } from '../services/alertHubService.ts';
import { resolveUserEntitlement, type UserEntitlement } from '../services/subscriptionService.ts';
import {
  isSuperAdminEmail,
  verifyFirebaseOwnerIdToken,
  type OwnerAuthenticatedRequest,
} from './requireOwner.ts';

export interface ClientDataRequest extends OwnerAuthenticatedRequest {
  entitlement?: UserEntitlement;
  dataQuota?: ClientDataQuota;
  apiKeyPrefix?: string | null;
}

const tenantBuckets = new Map<string, number[]>();

function checkTenantRate(uid: string, maxPerMin: number): boolean {
  if (maxPerMin <= 0) return false;
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (tenantBuckets.get(uid) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxPerMin) {
    tenantBuckets.set(uid, recent);
    return false;
  }
  recent.push(now);
  tenantBuckets.set(uid, recent);
  return true;
}

/**
 * Dual auth middleware for the client Data Platform:
 * - Accepts `Authorization: Bearer <Firebase JWT>` (web UI subscribers)
 * - OR `x-api-key: ve_live_...` (programmatic REST / Python pandas clients on PRO/ELITE)
 * Always resolves the caller's live subscription tier from SQLite, checks daily row budget,
 * and applies per-tenant sliding-window rate limits.
 */
export function requireApiKeyOrTier(minTier: PlanTier) {
  return async (req: ClientDataRequest, res: Response, next: NextFunction): Promise<void> => {
    const rawApiKey = (req.header('x-api-key') || '').trim();
    const authHeader = req.header('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);

    let uid = '';
    let email = '';
    let apiKeyPrefix: string | null = null;
    let isApiKeyCall = false;

    if (rawApiKey) {
      const keyRow = lookupActiveApiKey(rawApiKey);
      if (!keyRow) {
        res.status(401).json({
          ok: false,
          code: 'API_KEY_INVALID',
          error: 'Invalid or revoked API key.',
        });
        return;
      }
      uid = keyRow.uid;
      apiKeyPrefix = keyRow.keyPrefix;
      isApiKeyCall = true;
    } else if (bearerMatch?.[1]?.trim()) {
      const verified = await verifyFirebaseOwnerIdToken(bearerMatch[1].trim(), {
        allowAnyVerifiedUser: true,
      });
      if (!verified.ok) {
        res.status(401).json({
          ok: false,
          code: 'AUTH_INVALID',
          error: `Unauthorized: ${verified.reason}`,
        });
        return;
      }
      uid = verified.identity.uid || verified.identity.email;
      email = verified.identity.email;
    } else {
      res.status(401).json({
        ok: false,
        code: 'AUTH_REQUIRED',
        error: 'Sign in with Google or pass a valid x-api-key header.',
      });
      return;
    }

    const entitlement = resolveUserEntitlement({ uid, email });
    const isOwner = entitlement.isOwner || isSuperAdminEmail(entitlement.email);
    const effectiveTier: PlanTier = isOwner ? 'ELITE' : entitlement.tier;
    const quota = CLIENT_DATA_QUOTAS[effectiveTier];

    req.ownerIdentity = { method: isApiKeyCall ? 'api_key' : 'firebase_id_token', email: entitlement.email, uid: entitlement.uid };
    req.entitlement = entitlement;
    req.dataQuota = quota;
    req.apiKeyPrefix = apiKeyPrefix;

    if (isApiKeyCall && !isOwner && !quota.apiAllowed) {
      res.status(402).json({
        ok: false,
        code: 'API_PLAN_REQUIRED',
        error: `Programmatic API key access requires PRO or ELITE (current: ${entitlement.tier}).`,
      });
      return;
    }

    if (!isOwner && !hasTierAtLeast(effectiveTier, minTier)) {
      res.status(402).json({
        ok: false,
        code: 'PLAN_UPGRADE_REQUIRED',
        requiredTier: minTier,
        currentTier: effectiveTier,
        error: `This dataset requires ${minTier} plan (current: ${effectiveTier}).`,
      });
      return;
    }

    if (!isOwner && !checkTenantRate(entitlement.uid, quota.reqPerMin)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT_EXCEEDED',
        error: `Rate limit exceeded (${quota.reqPerMin} req/min on ${effectiveTier}).`,
      });
      return;
    }

    if (!isOwner) {
      const usage = getApiUsageToday(entitlement.uid);
      if (usage.rowsReturned >= quota.dailyRowLimit) {
        emitAlert({
          section: 'SYSTEM_HEALTH',
          severity: 'INFO',
          title: `Data API Quota Reached — ${entitlement.email || entitlement.uid}`,
          body: `Used ${usage.rowsReturned}/${quota.dailyRowLimit} rows today on ${effectiveTier} (${apiKeyPrefix ?? 'web'}).`,
          dedupeKey: `data-quota:${entitlement.uid}`,
          cooldownMs: 3600_000,
        });
        res.status(429).json({
          ok: false,
          code: 'DAILY_ROW_LIMIT_EXCEEDED',
          used: usage.rowsReturned,
          limit: quota.dailyRowLimit,
          error: `Daily row quota reached (${usage.rowsReturned}/${quota.dailyRowLimit}) on ${effectiveTier}. Resets 00:00 IST.`,
        });
        return;
      }
    }

    next();
  };
}
