import { randomUUID } from 'node:crypto';
import { VISITORS } from '@launchwrighthq/auth';
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CAPTURE_HOOKS, REFERRAL_CAPTURE, REFERRAL_LINKS } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.close();
});

const tokenOf = async (): Promise<string> => (await t.app.get(REFERRAL_LINKS).getOrCreate(TENANT, randomUUID())).token;

describe('CaptureService.capture', () => {
  beforeEach(async () => {
    t = await testApp({ clock: fakeClock('2026-12-12T09:00:00Z') });
  });

  it('keeps the first touch and refuses a later one', async () => {
    const capture = t.app.get(REFERRAL_CAPTURE);
    const first = await tokenOf();
    const later = await tokenOf();
    const visitor = await t.visitor();
    expect(await capture.capture(TENANT, visitor.id, { kind: 'telegram', startParam: `c4__${first}__c_x1` })).toBe('captured');
    expect(await capture.capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${later}` })).toBe('taken');
    expect(await capture.held(TENANT, visitor.id)).toEqual({ token: first, code: 4, clickId: 'x1', via: 'telegram', at: '2026-12-12T09:00:00.000Z', linkKind: 'user' });
  });

  it('gives the link of the arrival also when an earlier touch holds the visitor', async () => {
    const capture = t.app.get(REFERRAL_CAPTURE);
    const [first, later] = [await tokenOf(), await tokenOf()];
    const visitor = await t.visitor();
    const got = [await capture.arrive(TENANT, visitor.id, { kind: 'web', url: `/?ref=${first}` }), await capture.arrive(TENANT, visitor.id, { kind: 'web', url: `/?ref=${later}` })];
    expect(got.map((g) => [g.outcome, g.link?.token])).toEqual([
      ['captured', first],
      ['taken', later],
    ]);
  });

  it('runs each capture hook as the tenant, for a first touch and for a later touch', async () => {
    const seen: string[] = [];
    t.app.get(CAPTURE_HOOKS).register({
      name: 'test',
      arrived: async (ctx) => {
        seen.push(`${ctx.link.token}:${ctx.outcome}:${currentTenant()}`);
      },
    });
    const [first, later] = [await tokenOf(), await tokenOf()];
    const visitor = await t.visitor();
    for (const token of [first, later]) await asTenant(randomUUID(), () => t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${token}` }));
    expect(seen).toEqual([`${first}:captured:${TENANT}`, `${later}:taken:${TENANT}`]);
  });

  it('holds nothing for a token of no link, so a later good touch wins', async () => {
    const capture = t.app.get(REFERRAL_CAPTURE);
    const visitor = await t.visitor();
    expect(await capture.capture(TENANT, visitor.id, { kind: 'web', url: '/?ref=r_0000000000' })).toBe('unknown_link');
    const good = await tokenOf();
    expect(await capture.capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${good}` })).toBe('captured');
  });

  it('holds nothing for a visitor that became a user', async () => {
    const visitor = await t.visitor();
    const userId = await t.signUp('ada');
    await t.app.get(VISITORS).attach(TENANT, visitor.id, userId);
    expect(await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${await tokenOf()}` })).toBe('taken');
  });
});

describe('CaptureService.capture with an adapter off', () => {
  beforeEach(async () => {
    t = await testApp({ referrals: { capture: { web: false } } });
  });

  it('reads no referral from an arrival of an adapter that config turns off', async () => {
    const visitor = await t.visitor();
    expect(await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${await tokenOf()}` })).toBe('none');
  });
});
