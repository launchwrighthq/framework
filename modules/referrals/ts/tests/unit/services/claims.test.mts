import { randomUUID } from 'node:crypto';
import { DEVICES } from '@launchwrighthq/auth';
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, FRAUD_SIGNALS, REFERRAL_CAPTURE, REFERRAL_CLAIMS, REFERRAL_LINKS, referralClaimed, referralConfirmed, referralRejected } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.close();
});

const rows = () => t.db.select().from(claims);

async function inviterToken(): Promise<{ inviterId: string; token: string }> {
  const inviterId = await t.signUp(`inviter-${randomUUID()}`);
  const link = await t.app.get(REFERRAL_LINKS).getOrCreate(TENANT, inviterId);
  return { inviterId, token: link.token };
}

describe('ClaimService.claimNewUser through sign-up', () => {
  beforeEach(async () => {
    t = await testApp();
  });

  it('writes one pending claim for a new user whose visitor holds a referral', async () => {
    const { inviterId, token } = await inviterToken();
    const visitor = await t.visitor();
    expect(await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${token}&c=k1` })).toBe('captured');
    const inviteeId = await t.signUp('invitee', { cookie: visitor.cookie });
    expect(await rows()).toEqual([expect.objectContaining({ inviterId, inviteeId, linkToken: token, state: 'pending', clickId: 'k1', signals: [] })]);
    expect(await t.events(referralClaimed)).toEqual([expect.objectContaining({ inviterId, inviteeId, state: 'pending', signals: [], partnerLinkId: null })]);
  });

  it('writes no claim for a new user whose visitor holds no referral', async () => {
    const visitor = await t.visitor();
    await t.signUp('plain', { cookie: visitor.cookie });
    expect(await rows()).toEqual([]);
  });

  it('holds the claim of an invitee who signs up from an IP of the inviter', async () => {
    const { inviterId, token } = await inviterToken();
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'inviter-device-1' }, { ip: '198.51.100.9' });
    const visitor = await t.visitor();
    await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'telegram', startParam: token });
    await t.signUp('twin', { cookie: visitor.cookie, place: { ip: '198.51.100.9' } });
    expect(await rows()).toEqual([expect.objectContaining({ state: 'held', signals: ['linked_account'] })]);
  });
});

describe('ClaimService.claim signals', () => {
  it('asks each fraud signal as the tenant of the claim', async () => {
    t = await testApp();
    const seen: Array<string | undefined> = [];
    t.app.get(FRAUD_SIGNALS).register({ name: 'tenant_reader', fires: async () => (seen.push(currentTenant()), false) });
    const { token } = await inviterToken();
    await asTenant(randomUUID(), () => t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: randomUUID(), isNewUser: true, referral: { token } }));
    expect(seen).toEqual([TENANT]);
  });
});

describe('ClaimService.claim refusals', () => {
  beforeEach(async () => {
    t = await testApp();
  });

  it('refuses an unknown link and writes no row', async () => {
    const out = await t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: randomUUID(), isNewUser: true, referral: { token: 'r_0000000000' } });
    expect(out).toEqual({ outcome: 'unknown_link', claim: null });
    expect(await rows()).toEqual([]);
  });

  it('refuses a user that the caller did not create and writes no row', async () => {
    const { token } = await inviterToken();
    const out = await t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: randomUUID(), isNewUser: false, referral: { token } });
    expect(out).toEqual({ outcome: 'not_new_user', claim: null });
    expect(await rows()).toEqual([]);
  });

  it('refuses the link of the invitee itself and writes no row', async () => {
    const { inviterId, token } = await inviterToken();
    const out = await t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: inviterId, isNewUser: true, referral: { token } });
    expect(out).toEqual({ outcome: 'self_referral', claim: null });
    expect(await rows()).toEqual([]);
  });

  it('refuses a second claim of one invitee and keeps the first row', async () => {
    const first = await inviterToken();
    const second = await inviterToken();
    const inviteeId = randomUUID();
    const service = t.app.get(REFERRAL_CLAIMS);
    await service.claim({ tenantId: TENANT, inviteeId, isNewUser: true, referral: { token: first.token } });
    const out = await service.claim({ tenantId: TENANT, inviteeId, isNewUser: true, referral: { token: second.token } });
    expect(out).toEqual({ outcome: 'already_claimed', claim: null });
    expect((await rows()).map((r) => r.inviterId)).toEqual([first.inviterId]);
  });

  it('keeps the partner link and the link code of a partner arrival', async () => {
    const owner = randomUUID();
    const partnerLinkId = randomUUID();
    const link = await t.app.get(REFERRAL_LINKS).createPartnerLink(TENANT, { ownerId: owner, partnerLinkId });
    const out = await t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: randomUUID(), isNewUser: true, referral: { token: link.token, code: 7 } });
    expect(out.claim).toMatchObject({ inviterId: owner, partnerLinkId, params: { link_code: '7' }, state: 'pending' });
  });
});

describe('ClaimService moves', () => {
  let claimId: string;
  beforeEach(async () => {
    t = await testApp({ referrals: { signals: { linkedAccount: false } } });
    const { token } = await inviterToken();
    const out = await t.app.get(REFERRAL_CLAIMS).claim({ tenantId: TENANT, inviteeId: randomUUID(), isNewUser: true, referral: { token } });
    claimId = out.claim?.id ?? '';
  });

  it('confirms a pending claim and emits referrals.confirmed', async () => {
    const row = await t.app.get(REFERRAL_CLAIMS).confirm(TENANT, claimId);
    expect(row).toMatchObject({ state: 'confirmed', settledAt: expect.any(Date) });
    expect(await t.events(referralConfirmed)).toEqual([expect.objectContaining({ claimId })]);
  });

  it('rejects a confirmed claim with the reason and emits referrals.rejected', async () => {
    const service = t.app.get(REFERRAL_CLAIMS);
    await service.confirm(TENANT, claimId);
    const row = await service.reject(TENANT, claimId, { actorId: 'op-1', reason: 'A bought account' });
    expect(row).toMatchObject({ state: 'rejected', reason: 'A bought account' });
    expect(await t.events(referralRejected)).toEqual([expect.objectContaining({ claimId, from: 'confirmed', reason: 'A bought account', actorId: 'op-1' })]);
  });

  it('refuses a rejection without a reason with 400', async () => {
    await expect(t.app.get(REFERRAL_CLAIMS).reject(TENANT, claimId, { actorId: 'op-1', reason: ' ' })).rejects.toMatchObject({ status: 400, code: 'referrals.claim.reason' });
  });

  it('refuses to release a claim that is not held, and keeps its state', async () => {
    await expect(t.app.get(REFERRAL_CLAIMS).release(TENANT, claimId)).rejects.toMatchObject({ status: 409, code: 'referrals.claim.transition' });
    expect(await t.app.get(REFERRAL_CLAIMS).get(TENANT, claimId)).toMatchObject({ state: 'pending' });
  });

  it('refuses to confirm a rejected claim', async () => {
    const service = t.app.get(REFERRAL_CLAIMS);
    await service.reject(TENANT, claimId, { actorId: 'op-1', reason: 'Spam' });
    await expect(service.confirm(TENANT, claimId)).rejects.toMatchObject({ status: 409, code: 'referrals.claim.transition' });
  });

  it('gives 404 for a claim that does not exist', async () => {
    await expect(t.app.get(REFERRAL_CLAIMS).confirm(TENANT, randomUUID())).rejects.toMatchObject({ status: 404, code: 'referrals.claim.unknown' });
  });
});

describe('ClaimService.release', () => {
  beforeEach(async () => {
    t = await testApp();
  });

  it('moves a held claim to pending with no settle time', async () => {
    const { inviterId, token } = await inviterToken();
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'shared-key-1' }, {});
    const visitor = await t.visitor();
    await t.app.get(DEVICES).seen({ tenantId: TENANT, visitorId: visitor.id }, { deviceKey: 'shared-key-1' }, {});
    await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${token}` });
    const inviteeId = await t.signUp('same-phone', { cookie: visitor.cookie });
    const held = await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, inviteeId);
    expect(held).toMatchObject({ state: 'held', signals: ['linked_account'] });
    expect(await t.app.get(REFERRAL_CLAIMS).release(TENANT, held?.id ?? '')).toMatchObject({ state: 'pending', settledAt: null });
  });
});
