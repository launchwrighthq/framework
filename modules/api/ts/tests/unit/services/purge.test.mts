import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiIdempotency, apiOauthCodes, apiOauthRequests, apiOauthTokens, apiTables } from '../../../src/schema.mts';
import { purgeApi } from '../../../src/services/purge.mts';

const NOW = new Date('2026-11-23T10:00:00Z');
const DAY = 86_400_000;
const OLD = new Date(NOW.getTime() - 2 * DAY);
const FRESH = new Date(NOW.getTime() + DAY);
const TENANT = DEFAULT_TENANT_ID;

let db: Db;

beforeEach(async () => {
  db = await createTestDb(apiTables);
});

afterEach(async () => {
  await db.close();
});

describe('purgeApi', () => {
  it('deletes the OAuth and idempotency rows past expiry and keeps the fresh ones', async () => {
    const code = (codeHash: string, expiresAt: Date) => ({ tenantId: TENANT, clientId: 'c', userId: 'u', codeHash, codeChallenge: 'x', redirectUri: 'https://a.example/cb', expiresAt });
    await db.insert(apiOauthCodes).values([code('old', OLD), code('new', FRESH)]);
    const token = (hash: string, expiresAt: Date) => ({ tenantId: TENANT, family: 'f', clientId: 'c', userId: 'u', kind: 'access', hash, expiresAt });
    await db.insert(apiOauthTokens).values([token('old', OLD), token('new', FRESH)]);
    const request = (state: string, expiresAt: Date) => ({ clientId: 'c', redirectUri: 'https://a.example/cb', codeChallenge: 'x', state, expiresAt });
    await db.insert(apiOauthRequests).values([request('old', OLD), request('new', FRESH)]);
    const record = (key: string, expiresAt: Date) => ({ tenantId: TENANT, caller: 'u', key, requestHash: 'h', expiresAt });
    await db.insert(apiIdempotency).values([record('old', OLD), record('new', FRESH)]);
    expect(await purgeApi(db, NOW)).toEqual({ oauthCodes: 1, oauthTokens: 1, oauthRequests: 1, idempotency: 1 });
    expect((await db.select({ v: apiOauthCodes.codeHash }).from(apiOauthCodes)).map((r) => r.v)).toEqual(['new']);
    expect((await db.select({ v: apiOauthTokens.hash }).from(apiOauthTokens)).map((r) => r.v)).toEqual(['new']);
    expect((await db.select({ v: apiOauthRequests.state }).from(apiOauthRequests)).map((r) => r.v)).toEqual(['new']);
    expect((await db.select({ v: apiIdempotency.key }).from(apiIdempotency)).map((r) => r.v)).toEqual(['new']);
  });
});
