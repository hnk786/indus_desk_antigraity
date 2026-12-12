import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { NextFunction, Response } from 'express';
import { createRateLimiter, createRequireAuthMiddleware } from './requireAuth.ts';
import type { OwnerAuthenticatedRequest } from './requireOwner.ts';

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;
  return { res, getStatus: () => statusCode, getBody: () => body, headers };
}

function signTestJwt(payload: Record<string, unknown>, privateKeyPem: string, kid = 'k1'): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT', kid })}.${b64url(payload)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const sig = signer
    .sign(privateKeyPem, 'base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${unsigned}.${sig}`;
}

test('requireAuthenticatedUser rejects missing auth with 401 and allows any verified Firebase user', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const mw = createRequireAuthMiddleware({
    projectId: 'proj-1',
    publicKeysByKid: { k1: pubPem },
    nowEpochSec: 1_700_000_000,
  });

  // Unauthenticated
  const mock1 = makeMockRes();
  let next1 = false;
  await mw({ header: () => undefined } as unknown as OwnerAuthenticatedRequest, mock1.res, (() => {
    next1 = true;
  }) as NextFunction);
  assert.equal(next1, false);
  assert.equal(mock1.getStatus(), 401);

  // Any verified Firebase user (not owner)
  const token = signTestJwt(
    {
      iss: 'https://securetoken.google.com/proj-1',
      aud: 'proj-1',
      sub: 'user_abc',
      email: 'retail@example.com',
      email_verified: true,
      iat: 1_699_999_900,
      exp: 1_700_003_600,
    },
    privPem
  );
  const req2 = {
    header: (name: string) => (name.toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined),
  } as unknown as OwnerAuthenticatedRequest;
  const mock2 = makeMockRes();
  let next2 = false;
  await mw(req2, mock2.res, (() => {
    next2 = true;
  }) as NextFunction);
  assert.equal(next2, true);
  assert.equal(req2.ownerIdentity?.email, 'retail@example.com');
  assert.equal(req2.ownerIdentity?.uid, 'user_abc');
});

test('createRateLimiter enforces sliding window maxRequests and returns 429', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'ai' });
  const req = {
    ownerIdentity: { method: 'firebase_id_token', email: 'u@example.com', uid: 'u1' },
    headers: {},
    ip: '127.0.0.1',
  } as unknown as OwnerAuthenticatedRequest;

  let passed = 0;
  for (let i = 0; i < 2; i++) {
    const r = makeMockRes();
    limiter(req, r.res, () => {
      passed++;
    });
  }
  assert.equal(passed, 2);

  const r3 = makeMockRes();
  let passed3 = false;
  limiter(req, r3.res, () => {
    passed3 = true;
  });
  assert.equal(passed3, false);
  assert.equal(r3.getStatus(), 429);
  assert.ok(Number(r3.headers['Retry-After']) >= 1);
});
