import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

import {
  PRIMARY_SUPER_ADMIN_EMAIL,
  SUPER_ADMIN_EMAILS,
  isSuperAdminEmail,
} from '../../shared/superAdmins.ts';

export const SUPER_ADMIN_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;
const DEFAULT_LOCAL_OWNER_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;
export { SUPER_ADMIN_EMAILS, isSuperAdminEmail };

export interface VerifiedOwnerIdentity {
  method: 'firebase_id_token' | 'api_key';
  email: string;
  uid?: string;
}

export interface OwnerAuthenticatedRequest extends Request {
  ownerIdentity?: VerifiedOwnerIdentity;
}

export interface FirebaseJwtPayload {
  iss?: string;
  aud?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  iat?: number;
  exp?: number;
  auth_time?: number;
}

interface CertCacheEntry {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedCerts: CertCacheEntry | null = null;
let cachedProjectId: string | null = null;

export function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '').trim();
  if (fromEnv) {
    cachedProjectId = fromEnv;
    return cachedProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) {
      cachedProjectId = parsed.projectId.trim();
      return cachedProjectId;
    }
  } catch {
    // fallback handled below
  }
  return '';
}

export function getConfiguredServerOwnerEmail(override?: string): string {
  const raw = (override ?? process.env.OWNER_EMAIL ?? process.env.VITE_OWNER_EMAIL ?? '').trim().toLowerCase();
  return raw || DEFAULT_LOCAL_OWNER_EMAIL;
}

function base64UrlDecodeToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAtMs > now + 10_000) {
    return cachedCerts.certs;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Google x509 cert fetch failed (${res.status})`);
    }
    const certs = (await res.json()) as Record<string, string>;
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
    cachedCerts = {
      certs,
      expiresAtMs: now + maxAgeSec * 1000,
    };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

export interface VerifyTokenOptions {
  projectId?: string;
  ownerEmail?: string;
  allowAnyVerifiedUser?: boolean;
  publicKeysByKid?: Record<string, string>;
  nowEpochSec?: number;
}

export interface TokenVerificationResult {
  ok: true;
  identity: VerifiedOwnerIdentity;
  payload: FirebaseJwtPayload;
}

export interface TokenVerificationFailure {
  ok: false;
  reason: string;
}

/**
 * Cryptographically verifies a Firebase Auth RS256 ID token against Google's
 * public X.509 certificates (or injected keys for deterministic unit tests)
 * and asserts verified owner email ownership.
 */
export async function verifyFirebaseOwnerIdToken(
  token: string,
  options: VerifyTokenOptions = {}
): Promise<TokenVerificationResult | TokenVerificationFailure> {
  const parts = (token || '').trim().split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'Malformed JWT token' };
  }

  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: FirebaseJwtPayload;
  try {
    header = JSON.parse(base64UrlDecodeToBuffer(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    payload = JSON.parse(base64UrlDecodeToBuffer(payloadB64).toString('utf8')) as FirebaseJwtPayload;
  } catch {
    return { ok: false, reason: 'Invalid JWT base64/JSON encoding' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, reason: 'Unsupported JWT algorithm or missing kid' };
  }

  const projectId = (options.projectId ?? getFirebaseProjectId()).trim();
  if (!projectId) {
    return { ok: false, reason: 'Firebase projectId is not configured on server' };
  }

  const nowSec = options.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, reason: 'Firebase ID token expired' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { ok: false, reason: 'Firebase ID token issued-at timestamp invalid' };
  }
  if (payload.aud !== projectId) {
    return { ok: false, reason: 'Firebase ID token audience mismatch' };
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    return { ok: false, reason: 'Firebase ID token issuer mismatch' };
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    return { ok: false, reason: 'Firebase ID token missing subject' };
  }

  let publicKeys: Record<string, string>;
  try {
    publicKeys = options.publicKeysByKid ?? (await fetchGooglePublicCerts());
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Unable to load Firebase signing certificates',
    };
  }

  const pemKey = publicKeys[header.kid];
  if (!pemKey) {
    return { ok: false, reason: 'Unknown Firebase signing key ID' };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureBuf = base64UrlDecodeToBuffer(sigB64);
    const validSig = verifier.verify(pemKey, signatureBuf);
    if (!validSig) {
      return { ok: false, reason: 'Invalid Firebase ID token signature' };
    }
  } catch {
    return { ok: false, reason: 'Signature verification error' };
  }

  const expectedOwner = getConfiguredServerOwnerEmail(options.ownerEmail);
  const tokenEmail = (payload.email ?? '').trim().toLowerCase();
  if (!payload.email_verified || !tokenEmail) {
    return { ok: false, reason: 'Authenticated user email is missing or unverified' };
  }
  if (!options.allowAnyVerifiedUser && tokenEmail !== expectedOwner && !isSuperAdminEmail(tokenEmail)) {
    return { ok: false, reason: 'Authenticated user is not the platform owner' };
  }

  return {
    ok: true,
    identity: {
      method: 'firebase_id_token',
      email: tokenEmail,
      uid: payload.sub,
    },
    payload,
  };
}

export interface RequireOwnerMiddlewareOptions {
  ownerEmail?: string;
  projectId?: string;
  apiKeys?: string[];
  publicKeysByKid?: Record<string, string>;
  nowEpochSec?: number;
}

/**
 * Creates strict Express Owner-Only middleware:
 * - Allows verified Firebase ID tokens (Authorization: Bearer <token>) whose verified
 *   email matches process.env.OWNER_EMAIL (or primary admin default in local dev).
 * - Allows valid server-to-server x-api-key calls matching SOCIAL_RUNNER_API_KEY
 *   or INGESTION_SYNC_SECRET (for Python editorial runner).
 * - Returns HTTP 403 Forbidden for all non-owner, unverified, missing, or invalid credentials.
 */
export function createRequireOwnerMiddleware(options: RequireOwnerMiddlewareOptions = {}) {
  return async (req: OwnerAuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const expectedOwner = getConfiguredServerOwnerEmail(options.ownerEmail);

    // 1. Server-to-server x-api-key verification for Python runner / automated jobs
    const rawApiKeyHeader = req.header('x-api-key') || '';
    if (rawApiKeyHeader.trim().length > 0) {
      const configuredKeys = (
        options.apiKeys ?? [
          process.env.SOCIAL_RUNNER_API_KEY || '',
          process.env.INGESTION_SYNC_SECRET || '',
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
          email: expectedOwner,
        };
        next();
        return;
      }

      res.status(403).json({
        error: 'Forbidden: Invalid server API key for owner-restricted endpoint.',
        code: 'OWNER_API_KEY_FORBIDDEN',
      });
      return;
    }

    // 2. Firebase Auth Bearer ID token verification
    const authHeader = req.header('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!bearerMatch || !bearerMatch[1]?.trim()) {
      res.status(403).json({
        error: 'Forbidden: Owner authentication required.',
        code: 'OWNER_AUTH_REQUIRED',
      });
      return;
    }

    const result = await verifyFirebaseOwnerIdToken(bearerMatch[1].trim(), {
      projectId: options.projectId,
      ownerEmail: expectedOwner,
      publicKeysByKid: options.publicKeysByKid,
      nowEpochSec: options.nowEpochSec,
    });

    if (!result.ok) {
      res.status(403).json({
        error: 'Forbidden: Access restricted exclusively to the platform owner.',
        code: 'OWNER_FORBIDDEN',
      });
      return;
    }

    req.ownerIdentity = result.identity;
    next();
  };
}

export const requireOwner = createRequireOwnerMiddleware();
