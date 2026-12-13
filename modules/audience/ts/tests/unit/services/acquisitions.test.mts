import { userCreated } from '@launchwrighthq/auth';
import { T1 } from '@launchwrighthq/console/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACQUISITIONS, audienceAcquisitions, type UserAcquiredPayload, userAcquired } from '../../../src/index.mts';
import { type AudienceTest, ago, attachVisitor, bootAudience, seedUser } from '../../support/app.mts';

let t: AudienceTest;
beforeEach(async () => {
  t = await bootAudience({ audience: { ownHosts: ['podcasts.example'] } });
});
afterEach(async () => {
  await t.close();
});

async function rowOf(userId: string) {
  const [row] = await t.db.select().from(audienceAcquisitions).where(eq(audienceAcquisitions.userId, userId));
  return row;
}

describe('AcquisitionService.record', () => {
  it('writes the door of the visitor that the user became', async () => {
    const touch = { surface: 'browser', utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'spring' }, referrer: 'https://www.google.com/' };
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(1), visitor: { touch } });
    expect(await t.app.get(ACQUISITIONS).record(T1, id)).toBe('written');
    expect(await rowOf(id)).toMatchObject({ tenantId: T1, source: 'paid', channel: 'google', rule: 'utm-paid', surface: 'browser', utmCampaign: 'spring', referrerHost: 'www.google.com', createdAt: ago(1) });
  });

  it('keeps the first door when a later event names another visitor', async () => {
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(1), visitor: { touch: { referrer: 'https://www.bing.com/' } } });
    await t.app.get(ACQUISITIONS).record(T1, id);
    await attachVisitor(t.db, T1, id, { touch: { referrer: 'https://www.instagram.com/' }, attachedAt: ago(1) });
    expect(await t.app.get(ACQUISITIONS).record(T1, id)).toBe('kept');
    expect(await rowOf(id)).toMatchObject({ source: 'search', channel: 'bing' });
  });

  it('gives a no-visitor row the door of a visitor that attaches inside the window', async () => {
    // The sign-in attaches the visitor after the transaction that created the user.
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(1) });
    expect(await t.app.get(ACQUISITIONS).record(T1, id)).toBe('written');
    expect(await rowOf(id)).toMatchObject({ source: 'direct', rule: 'no-visitor' });
    await attachVisitor(t.db, T1, id, { touch: { referrer: 'https://t.co/x' }, attachedAt: new Date(ago(1).getTime() + 5_000) });
    expect(await t.app.get(ACQUISITIONS).record(T1, id)).toBe('written');
    expect(await rowOf(id)).toMatchObject({ source: 'social', channel: 'x', rule: 'social-referrer' });
  });

  it('leaves a no-visitor row when the visitor attaches after the window', async () => {
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(2) });
    await t.app.get(ACQUISITIONS).record(T1, id);
    await attachVisitor(t.db, T1, id, { touch: { referrer: 'https://t.co/x' }, attachedAt: ago(1) });
    expect(await t.app.get(ACQUISITIONS).record(T1, id)).toBe('kept');
    expect(await rowOf(id)).toMatchObject({ source: 'direct', rule: 'no-visitor' });
  });

  it('writes the record and emits audience.user_acquired on auth.user_created', async () => {
    const acquired: UserAcquiredPayload[] = [];
    t.app.events.on(userAcquired, (p) => {
      acquired.push(p);
    });
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(0, 1), visitor: { referral: { inviterId: 'u-ann' } } });
    await t.app.events.emit(userCreated, { userId: id, tenantId: T1, how: 'email' });
    expect(await rowOf(id)).toMatchObject({ source: 'invite', channel: 'invite', rule: 'invite' });
    expect(acquired).toEqual([{ userId: id, tenantId: T1, source: 'invite', channel: 'invite', rule: 'invite' }]);
  });
});
