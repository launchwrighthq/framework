import { randomUUID } from 'node:crypto';
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { QUEUE, registeredSchedules } from '@launchwrighthq/queue';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, ClaimService, FRAUD_SIGNALS, QUALIFIERS, REFERRAL_CAPTURE, REFERRAL_CLAIMS, REFERRAL_LINKS, REFERRAL_REWARDS, sweepJob } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let clock: FakeClock;
beforeEach(async () => {
  clock = fakeClock('2026-12-12T09:00:00Z');
  t = await testApp({ clock, referrals: { claimWindow: 30 } });
});
afterEach(async () => {
  await t.close();
});

/** A claim of a signed-up invitee: the sign-up opens the session that `signed_in` reads. */
async function signedInClaim(): Promise<string> {
  const inviter = await t.app.get(REFERRAL_LINKS).getOrCreate(TENANT, randomUUID());
  const visitor = await t.visitor();
  await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${inviter.token}` });
  const inviteeId = await t.signUp(`invitee-${randomUUID()}`, { cookie: visitor.cookie });
  return (await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, inviteeId))?.id ?? '';
}

async function runSweep(): Promise<void> {
  await t.app.get(QUEUE).dispatch(sweepJob, undefined);
  await t.app.get(QUEUE).worker({ scheduler: false, concurrency: 1 }).runOnce();
}

const stateOf = async (id: string): Promise<string> => (await t.app.get(REFERRAL_CLAIMS).get(TENANT, id)).state;

describe('sweepJob', () => {
  it('runs every minute on the schedule of the provider', () => {
    expect(registeredSchedules().find((s) => s.name === 'referrals.sweep')).toMatchObject({ cron: '* * * * *', def: sweepJob });
  });

  it('confirms a pending claim whose invitee signed in', async () => {
    const id = await signedInClaim();
    expect(await stateOf(id)).toBe('pending');
    await runSweep();
    expect(await stateOf(id)).toBe('confirmed');
  });

  it('asks the qualifier as the tenant of each claim', async () => {
    const seen: Array<string | undefined> = [];
    t.app.get(QUALIFIERS).register({ name: 'tenant_reader', qualifies: async () => (seen.push(currentTenant()), false) });
    const service = new ClaimService(t.db, { links: t.app.get(REFERRAL_LINKS), signals: t.app.get(FRAUD_SIGNALS), qualifiers: t.app.get(QUALIFIERS), qualifier: 'tenant_reader', claimWindow: 30, rewards: t.app.get(REFERRAL_REWARDS), clock });
    await signedInClaim();
    await asTenant(randomUUID(), () => service.sweep());
    expect(seen).toEqual([TENANT]);
  });

  it('leaves a claim older than the claim window pending', async () => {
    // The sweep runs here without the queue: a job dispatched at the moved clock would wait for its run time.
    const id = await signedInClaim();
    clock.set('2027-01-12T09:00:01Z');
    expect(await t.app.get(REFERRAL_CLAIMS).sweep()).toBe(0);
    expect(await stateOf(id)).toBe('pending');
  });

  it('confirms a claim that an operator released after the claim window of the sign-up', async () => {
    const id = await signedInClaim();
    await t.db.update(claims).set({ state: 'held' });
    clock.set('2027-02-12T09:00:00Z');
    await t.app.get(REFERRAL_CLAIMS).release(TENANT, id);
    expect(await t.app.get(REFERRAL_CLAIMS).get(TENANT, id)).toMatchObject({ state: 'pending', releasedAt: clock.date() });
    expect(await t.app.get(REFERRAL_CLAIMS).sweep()).toBe(1);
    expect(await stateOf(id)).toBe('confirmed');
  });

  it('leaves the claim of an invitee with no session, and of a partner link, pending', async () => {
    const lonely = await insertClaim(t.db, { claimedAt: clock.date() });
    // This invitee has a session: only the partner link keeps the claim out of the sweep.
    const signedIn = await t.signUp('partner-invitee');
    const partner = await insertClaim(t.db, { claimedAt: clock.date(), inviteeId: signedIn, partnerLinkId: randomUUID() });
    await runSweep();
    expect([await stateOf(lonely.id), await stateOf(partner.id)]).toEqual(['pending', 'pending']);
  });
});
