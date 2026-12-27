import type { NextFunction, Response } from 'express';
import {
  hasTierAtLeast,
  type PlanTier,
} from '../../shared/subscriptionPlans.ts';
import type { UsageMetric } from '../db/subscriptionDb.ts';
import {
  consumeDailyQuota,
  resolveUserEntitlement,
  type UserEntitlement,
} from '../services/subscriptionService.ts';
import {
  isSuperAdminEmail,
  verifyFirebaseOwnerIdToken,
  type OwnerAuthenticatedRequest,
} from './requireOwner.ts';

export interface EntitledRequest extends OwnerAuthenticatedRequest {
  entitlement?: UserEntitlement;
}

/**
 * Verifies the caller's Firebase ID token (or server API key), resolves their
 * authoritative subscription tier from SQLite, and enforces `minTier`.
 * Returns HTTP 401 when unauthenticated, HTTP 402 when under-tiered.
 */
export function requireTier(minTier: PlanTier) {
  return async (req: EntitledRequest, res: Response, next: NextFunction): Promise<void> => {
    // Already authenticated via an earlier middleware (e.g., requireAuthenticatedUser)
    if (!req.ownerIdentity) {
      const authHeader = req.header('authorization') || '';
      const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!bearerMatch || !bearerMatch[1]?.trim()) {
        res.status(401).json({
          ok: false,
          code: 'AUTH_REQUIRED',
          error: 'Sign in with Google to access this feature.',
        });
        return;
      }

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
      req.ownerIdentity = verified.identity;
    }

    const entitlement = resolveUserEntitlement({
      uid: req.ownerIdentity.uid,
      email: req.ownerIdentity.email,
    });
    req.entitlement = entitlement;

    if (entitlement.isOwner || isSuperAdminEmail(entitlement.email)) {
      next();
      return;
    }

    if (!hasTierAtLeast(entitlement.tier, minTier)) {
      res.status(402).json({
        ok: false,
        code: 'PLAN_UPGRADE_REQUIRED',
        requiredTier: minTier,
        currentTier: entitlement.tier,
        error: `This feature requires the ${minTier} plan (current: ${entitlement.tier}).`,
      });
      return;
    }

    next();
  };
}

/**
 * Enforces a per-day IST usage quota for the caller's resolved plan tier.
 * Owner bypasses quota caps automatically via ELITE (-1 limit).
 */
export function enforceUsageQuota(metric: UsageMetric) {
  return (req: EntitledRequest, res: Response, next: NextFunction): void => {
    if (!req.ownerIdentity) {
      next();
      return;
    }
    const entitlement =
      req.entitlement ??
      resolveUserEntitlement({
        uid: req.ownerIdentity.uid,
        email: req.ownerIdentity.email,
      });
    req.entitlement = entitlement;

    if (entitlement.isOwner || isSuperAdminEmail(entitlement.email)) {
      next();
      return;
    }

    const result = consumeDailyQuota({
      uid: entitlement.uid,
      tier: entitlement.tier,
      metric,
    });
    if (!result.allowed) {
      res.status(429).json({
        ok: false,
        code: 'PLAN_QUOTA_EXCEEDED',
        metric,
        used: result.used,
        limit: result.limit,
        currentTier: entitlement.tier,
        error: `Daily ${metric === 'ai_query' ? 'AI Copilot' : 'backtest'} limit reached (${result.used}/${result.limit}) on your ${entitlement.tier} plan.`,
      });
      return;
    }
    next();
  };
}
