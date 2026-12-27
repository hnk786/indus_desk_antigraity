import express from 'express';
import { createRateLimiter, requireAuthenticatedUser } from '../middleware/requireAuth.ts';
import { verifyFirebaseOwnerIdToken, type OwnerAuthenticatedRequest } from '../middleware/requireOwner.ts';
import { parseUserAgent, resolveGeoLocation } from '../engines/clientTelemetryParser.ts';
import { getSubscriptionDb } from '../db/subscriptionDb.ts';
import { claimDevice, releaseDevice } from '../services/deviceLockService.ts';
import {
  ingestError,
  ingestEvents,
  ingestHeartbeat,
  type HeartbeatPayload,
  type IncomingTelemetryEvent,
} from '../services/clientTelemetryService.ts';

async function tryExtractIdentity(req: express.Request): Promise<{ uid?: string; email?: string } | null> {
  const authHeader = req.header('authorization') || '';
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m?.[1]?.trim()) return null;
  const verified = await verifyFirebaseOwnerIdToken(m[1].trim(), { allowAnyVerifiedUser: true });
  if (!verified.ok) return null;
  return { uid: verified.identity.uid, email: verified.identity.email };
}

export function createTelemetryRouter(): express.Router {
  const router = express.Router();
  const heartbeatLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60, keyPrefix: 'tel_hb' });
  const eventLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 80, keyPrefix: 'tel_ev' });
  const errorLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 25, keyPrefix: 'tel_err' });

  router.post('/telemetry/heartbeat', heartbeatLimiter, async (req, res) => {
    try {
      const identity = await tryExtractIdentity(req);
      const body = (req.body ?? {}) as HeartbeatPayload;
      const result = await ingestHeartbeat(
        body,
        req.headers as Record<string, string | string[] | undefined>,
        req.ip,
        identity
      );
      if (!result.ok) {
        res.status(409).json(result.deviceLock);
        return;
      }
      res.status(200).json({ ok: true });
    } catch {
      res.status(200).json({ ok: true });
    }
  });

  router.post('/telemetry/event', eventLimiter, async (req, res) => {
    try {
      const identity = await tryExtractIdentity(req);
      const sessionId = String(req.body?.sessionId ?? '').trim();
      const events = Array.isArray(req.body?.events) ? (req.body.events as IncomingTelemetryEvent[]) : [];
      const inserted = ingestEvents(sessionId, events, identity);
      res.status(200).json({ ok: true, inserted });
    } catch {
      res.status(200).json({ ok: true, inserted: 0 });
    }
  });

  router.post('/telemetry/error', errorLimiter, (req, res) => {
    try {
      ingestError(
        {
          message: String(req.body?.message ?? ''),
          section: typeof req.body?.section === 'string' ? req.body.section : undefined,
        },
        req.headers as Record<string, string | string[] | undefined>
      );
    } catch {
      // non-fatal
    }
    res.status(200).json({ ok: true });
  });

  // Explicit single-device takeover / release
  router.post('/auth/device/claim', requireAuthenticatedUser, async (req: OwnerAuthenticatedRequest, res) => {
    const identity = req.ownerIdentity!;
    const deviceId = String(req.body?.deviceId ?? req.header('x-device-id') ?? '').trim().slice(0, 80);
    const sessionId = String(req.body?.sessionId ?? '').trim().slice(0, 80) || `claim-${Date.now()}`;
    if (!deviceId) {
      res.status(400).json({ ok: false, error: 'deviceId is required.' });
      return;
    }
    const ua = parseUserAgent(
      String(req.headers['user-agent'] ?? ''),
      String(req.headers['sec-ch-ua-platform'] ?? '')
    );
    const { geo, ipHash } = await resolveGeoLocation(
      req.headers as Record<string, string | string[] | undefined>,
      req.ip,
      getSubscriptionDb()
    );
    const result = claimDevice(identity.uid || identity.email, identity.email, {
      deviceId,
      sessionId,
      os: ua.os,
      browser: ua.browser,
      deviceType: ua.deviceType,
      city: geo.city,
      country: geo.country,
      ipHash,
    });
    if (!result.ok) {
      res.status(409).json(result);
      return;
    }
    res.status(200).json({ ok: true });
  });

  router.post('/auth/device/release', requireAuthenticatedUser, (req: OwnerAuthenticatedRequest, res) => {
    const identity = req.ownerIdentity!;
    const deviceId = String(req.body?.deviceId ?? req.header('x-device-id') ?? '').trim().slice(0, 80);
    releaseDevice(identity.uid || identity.email, deviceId);
    res.status(200).json({ ok: true });
  });

  return router;
}
