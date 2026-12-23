import { devices, identities } from '@launchwrighthq/auth/schema';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256 } from '../../../src/drivers/pixel/contract.mts';
import { browserIds } from '../../../src/schema.mts';
import { BrowserIdService, GUEST_IDS_DAYS } from '../../../src/services/browser-ids.mts';
import { type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';

const clock = fakeClock('2026-12-14T10:00:00Z');
let t: GrowthApp;
let ids: BrowserIdService;
beforeEach(async () => {
  t = await growthApp({ clock });
  ids = new BrowserIdService(t.db, { clock });
});
afterEach(async () => {
  await t.close();
});

const factOf = (userId: string | null, subject = '') => ({ tenantId: TENANT, userId, subject });

describe('BrowserIdService.record', () => {
  it('keeps the ids that a later call leaves out and takes the new ones', async () => {
    const visitor = await t.arrive('/');
    await ids.record(TENANT, visitor.id, null, { fbp: 'fb.1.1.1', gclid: 'click-1' });
    await ids.record(TENANT, visitor.id, null, { fbp: 'fb.1.1.2' });
    await ids.record(TENANT, visitor.id, null, {});
    expect((await t.db.select().from(browserIds)).map((r) => r.ids)).toEqual([{ fbp: 'fb.1.1.2', gclid: 'click-1' }]);
  });

  it('starts afresh when another user signs in on the same browser', async () => {
    const visitor = await t.arrive('/');
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    await ids.record(TENANT, visitor.id, a, { fbp: 'fb.1.1.1', gclid: 'click-a' });
    await ids.record(TENANT, visitor.id, b, { fbp: 'fb.1.1.1' });
    expect(await t.db.select({ userId: browserIds.userId, ids: browserIds.ids }).from(browserIds)).toEqual([{ userId: b, ids: { fbp: 'fb.1.1.1' } }]);
  });
});

describe('BrowserIdService.identityOf', () => {
  it('gives the ids of the newest browser, the ones that it sent before the sign-in included', async () => {
    const first = await t.arrive('/');
    const userId = await t.join('friend', first.cookie);
    await ids.record(TENANT, crypto.randomUUID(), userId, { fbp: 'old' });
    await clock.advance(1000);
    await ids.record(TENANT, first.id, null, { fbp: 'new', ga_client_id: '1.2' });
    expect((await ids.identityOf(factOf(userId))).clickIds).toEqual({ fbp: 'new', ga_client_id: '1.2' });
  });

  it('gives the ids of the visitor of a click with no user', async () => {
    const visitor = await t.arrive('/');
    await ids.record(TENANT, visitor.id, null, { ttp: 'tt-1' });
    expect(await ids.identityOf(factOf(null, `v:${visitor.id}:link`))).toEqual({ clickIds: { ttp: 'tt-1' } });
    expect(await ids.identityOf(factOf(null, 'k:click'))).toEqual({});
  });

  it('hashes the verified email for each network and takes the newest device', async () => {
    const userId = await t.join('friend');
    const mail = (email: string, emailVerified: boolean) => ({ tenantId: TENANT, userId, provider: 'google', subject: email, email, emailVerified, lastUsedAt: clock.date() });
    await t.db.insert(identities).values([mail('not-checked@example.com', false), mail('Ann.Reader+news@gmail.com', true)]);
    const seen = (deviceKey: string, day: string, place: object, forgottenAt: Date | null = null) => ({ tenantId: TENANT, userId, deviceKey, userAgent: `agent ${deviceKey}`, lastPlace: place, firstSeenAt: new Date(day), lastSeenAt: new Date(day), forgottenAt });
    await t.db.insert(devices).values([
      seen('old', '2026-12-01', { ip: '203.0.113.1', country: 'FR' }),
      seen('new', '2026-12-10', { ip: '203.0.113.2', country: 'DE' }),
      seen('gone', '2026-12-12', { ip: '203.0.113.3', country: 'US' }, clock.date()),
    ]);
    expect(await ids.identityOf(factOf(userId))).toEqual({
      clickIds: {},
      emailHash: sha256('ann.reader+news@gmail.com'),
      googleEmailHash: sha256('annreader@gmail.com'),
      userAgent: 'agent new',
      ip: '203.0.113.2',
      country: 'de',
    });
  });
});

describe('BrowserIdService.clearGuests', () => {
  it('deletes the old ids of a visitor with no user and keeps the ids of a user', async () => {
    const [guest, member] = [crypto.randomUUID(), crypto.randomUUID()];
    await ids.record(TENANT, guest, null, { fbp: 'guest' });
    await ids.record(TENANT, member, crypto.randomUUID(), { fbp: 'member' });
    await t.db.update(browserIds).set({ updatedAt: new Date(clock.now() - (GUEST_IDS_DAYS + 1) * 86_400_000) });
    expect(await ids.clearGuests()).toBe(1);
    expect((await t.db.select().from(browserIds)).map((r) => r.visitorId)).toEqual([member]);
  });
});
