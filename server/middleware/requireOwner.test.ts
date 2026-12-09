import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Response } from 'express';
import {
  createRequireOwnerMiddleware,
  type OwnerAuthenticatedRequest,
} from './requireOwner.ts';

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestJwt(
  payload: Record<string, unknown>,
  privateKeyPem: string,
  kid = 'test-kid-1'
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const h = base64UrlEncode(JSON.stringify(header));
  const p = base64UrlEncode(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = base64UrlEncode(signer.sign(privateKeyPem));
  return `${h}.${p}.${sig}`;
}

function makeMockReqRes(headers: Record<string, string>) {
  const lowered = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  const req = {
    header: (name: string) => lowered[name.toLowerCase()],
  } as unknown as OwnerAuthenticatedRequest;

  let statusCode = 200;
  let jsonBody: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  } as unknown as Response;

  return {
    req,
    res,
    getResult: () => ({ statusCode, jsonBody }),
  };
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TEST_PROJECT = 'indus-test-project';
const TEST_OWNER = 'hnk786@gmail.com';
const NOW = 1_760_000_000;

const middleware = createRequireOwnerMiddleware({
  ownerEmail: TEST_OWNER,
  projectId: TEST_PROJECT,
  apiKeys: ['runner-secret-key-987654321'],
  publicKeysByKid: { 'test-kid-1': publicKey },
  nowEpochSec: NOW,
});

test('requireOwner rejects unauthenticated request with HTTP 403', async () => {
  const { req, res, getResult } = makeMockReqRes({});
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(getResult().statusCode, 403);
});

test('requireOwner rejects non-owner verified Firebase JWT with HTTP 403', async () => {
  const token = signTestJwt(
    {
      iss: `https://securetoken.google.com/${TEST_PROJECT}`,
      aud: TEST_PROJECT,
      sub: 'uid_outsider_123',
      email: 'subscriber@example.com',
      email_verified: true,
      iat: NOW - 60,
      exp: NOW + 3600,
    },
    privateKey
  );
  const { req, res, getResult } = makeMockReqRes({ Authorization: `Bearer ${token}` });
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(getResult().statusCode, 403);
});

test('requireOwner rejects unverified owner email JWT with HTTP 403', async () => {
  const token = signTestJwt(
    {
      iss: `https://securetoken.google.com/${TEST_PROJECT}`,
      aud: TEST_PROJECT,
      sub: 'uid_owner_unverified',
      email: TEST_OWNER,
      email_verified: false,
      iat: NOW - 60,
      exp: NOW + 3600,
    },
    privateKey
  );
  const { req, res, getResult } = makeMockReqRes({ Authorization: `Bearer ${token}` });
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(getResult().statusCode, 403);
});

test('requireOwner rejects expired owner JWT with HTTP 403', async () => {
  const token = signTestJwt(
    {
      iss: `https://securetoken.google.com/${TEST_PROJECT}`,
      aud: TEST_PROJECT,
      sub: 'uid_owner_expired',
      email: TEST_OWNER,
      email_verified: true,
      iat: NOW - 7200,
      exp: NOW - 10,
    },
    privateKey
  );
  const { req, res, getResult } = makeMockReqRes({ Authorization: `Bearer ${token}` });
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(getResult().statusCode, 403);
});

test('requireOwner allows cryptographically verified owner Firebase JWT', async () => {
  const token = signTestJwt(
    {
      iss: `https://securetoken.google.com/${TEST_PROJECT}`,
      aud: TEST_PROJECT,
      sub: 'uid_owner_verified',
      email: TEST_OWNER,
      email_verified: true,
      iat: NOW - 60,
      exp: NOW + 3600,
    },
    privateKey
  );
  const { req, res } = makeMockReqRes({ Authorization: `Bearer ${token}` });
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(req.ownerIdentity?.method, 'firebase_id_token');
  assert.equal(req.ownerIdentity?.email, TEST_OWNER);
  assert.equal(req.ownerIdentity?.uid, 'uid_owner_verified');
});

test('requireOwner allows valid server-to-server x-api-key and rejects invalid x-api-key', async () => {
  const valid = makeMockReqRes({ 'x-api-key': 'runner-secret-key-987654321' });
  let validNext = false;
  await middleware(valid.req, valid.res, () => {
    validNext = true;
  });
  assert.equal(validNext, true);
  assert.equal(valid.req.ownerIdentity?.method, 'api_key');

  const bad = makeMockReqRes({ 'x-api-key': 'wrong-runner-key-0000' });
  let badNext = false;
  await middleware(bad.req, bad.res, () => {
    badNext = true;
  });
  assert.equal(badNext, false);
  assert.equal(bad.getResult().statusCode, 403);
});
