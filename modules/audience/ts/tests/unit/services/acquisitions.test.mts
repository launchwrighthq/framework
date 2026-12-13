import { randomBytes } from 'node:crypto';
import { userCreated, VISITORS } from '@launchwrighthq/auth';
import { type FirstTouch, visitors } from '@launchwrighthq/auth/schema';
import { T1 } from '@launchwrighthq/console/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACQUISITIONS, AcquisitionService, audienceAcquisitions, type UserAcquiredPayload, userAcquired } from '../../../src/index.mts';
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

describe('AcquisitionService.record from a stored first touch', () => {
  // The auth visitor service stores the touch, and a plain update attaches it, so the listener of
  // the app (with the telegram module off) does not write the row first.
  async function userWithTouch(touch: FirstTouch): Promise<string> {
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(0, 1) });
    const visitor = await t.app.get(VISITORS).touch(T1, randomBytes(32).toString('base64url'), touch);
    await t.db.update(visitors).set({ userId: id, attachedAt: ago(0, 1) }).where(eq(visitors.id, visitor.id));
    return id;
  }

  function service(): AcquisitionService {
    return new AcquisitionService({ db: t.db, classify: { telegram: true, ownHosts: ['podcasts.example'] }, attachWindowMs: 600_000 });
  }

  it('gives a Mini App user who opened a start link the Telegram link source', async () => {
    const id = await userWithTouch({ surface: 'miniapp', landing: '/app', userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36', startParam: 'promo42' });
    expect(await service().record(T1, id)).toBe('written');
    expect(await rowOf(id)).toMatchObject({ source: 'telegram-link', channel: 'telegram', rule: 'telegram-start', surface: 'miniapp', landing: '/app', startParam: 'promo42', inApp: null });
  });

  it('gives a visitor of an in-app browser the social source of its network', async () => {
    const id = await userWithTouch({ landing: '/series/7', userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0', startParam: 'promo42' });
    expect(await service().record(T1, id)).toBe('written');
    expect(await rowOf(id)).toMatchObject({ source: 'social', channel: 'instagram', rule: 'in-app', landing: '/series/7', inApp: 'instagram' });
  });
});
