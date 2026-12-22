import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ClaimRow, signedInQualifier } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const claimOf = (inviteeId: string): ClaimRow => ({
  id: randomUUID(),
  tenantId: TENANT,
  inviterId: randomUUID(),
  inviteeId,
  linkToken: 'r_0000000000',
  partnerLinkId: null,
  state: 'pending',
  signals: [],
  clickId: null,
  params: null,
  paramsMissing: null,
  landingId: null,
  variant: null,
  language: null,
  offer: null,
  claimedAt: new Date(0),
  releasedAt: null,
  settledAt: null,
  recoverFrom: null,
  reason: null,
});

describe('signedInQualifier', () => {
  it('holds for an invitee with a session of its own', async () => {
    const inviteeId = await t.signUp('ada');
    expect(await signedInQualifier.qualifies({ db: t.db, tenantId: TENANT, claim: claimOf(inviteeId), now: new Date(0) })).toBe(true);
  });

  it('does not hold for an invitee with no session', async () => {
    expect(await signedInQualifier.qualifies({ db: t.db, tenantId: TENANT, claim: claimOf(randomUUID()), now: new Date(0) })).toBe(false);
  });
});
