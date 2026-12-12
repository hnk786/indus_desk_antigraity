import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  getConfiguredServerOwnerEmail,
  verifyFirebaseOwnerIdToken,
  type OwnerAuthenticatedRequest,
} from './requireOwner.ts';

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface RequireAuthOptions {
  projectId?: string;
  apiKeys?: string[];
  publicKeysByKid?: Record<string, string>;
  nowEpochSec?: number;
}

/**
 * Verifies any signed-in Firebase user (verified email) or server x-api-key.
 * Prevents anonymous internet callers from exhausting GEMINI_API_KEY or
 * triggering forward-signal notifications.
 */
export function createRequireAuthMiddleware(options: RequireAuthOptions = {}) {
  return async (
    req: OwnerAuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const rawApiKeyHeader = req.header('x-api-key') || '';
    if (rawApiKeyHeader.trim().length > 0) {
      const configuredKeys = (
        options.apiKeys ?? [
          process.env.SOCIAL_RUNNER_API_KEY || '',
          process.env.INGESTION_SYNC_SECRET || '',
          process.env.TELEGRAM_CRON_SECRET || '',
        ]
      )
        .map((k) => k.trim())
        .filter((k) => k.length >= 8);

      const matched = configuredKeys.some((secret) =>
        constantTimeEquals(rawApiKeyHeader.trim(), secret)
      );
      if (matched) {
        req.ownerIdentity = {
          method: 'api_key',
          email: getConfiguredServerOwnerEmail(),
        };
        next();
        return;
      }
      res.status(401).json({
        error: 'Unauthorized: Invalid server API key.',
        code: 'AUTH_API_KEY_INVALID',
      });
      return;
    }

    const authHeader = req.header('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!bearerMatch || !bearerMatch[1]?.trim()) {
      res.status(401).json({
        error: 'Sign in with Google to access AI and strategy execution endpoints.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const result = await verifyFirebaseOwnerIdToken(bearerMatch[1].trim(), {
      projectId: options.projectId,
      allowAnyVerifiedUser: true,
      publicKeysByKid: options.publicKeysByKid,
      nowEpochSec: options.nowEpochSec,
    });

    if (!result.ok) {
      res.status(401).json({
        error: `Unauthorized: ${result.reason}`,
        code: 'AUTH_INVALID',
      });
      return;
    }

    req.ownerIdentity = result.identity;
    next();
  };
}

export const requireAuthenticatedUser = createRequireAuthMiddleware();

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

/**
 * Lightweight sliding-window in-memory rate limiter keyed by authenticated UID or IP.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const hits = new Map<string, number[]>();
  const windowMs = Math.max(1_000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);

  return (req: OwnerAuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const actor =
      req.ownerIdentity?.uid ||
      req.ownerIdentity?.email ||
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.ip ||
      'anon';
    const key = `${options.keyPrefix}:${actor}`;

    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded (${maxRequests} requests per ${Math.round(windowMs / 1000)}s). Retry in ${retryAfterSec}s.`,
        code: 'RATE_LIMITED',
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    if (hits.size > 2000) {
      for (const [k, list] of hits.entries()) {
        const active = list.filter((ts) => now - ts < windowMs);
        if (active.length === 0) hits.delete(k);
        else hits.set(k, active);
      }
    }

    next();
  };
}
