// The Realtime group of the partner API: the entry runs the handler of the Realtime page with a key,
// with its bot filter, and the group is bound only with the realtime service.
import type { Container } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API, partnerApiEntries } from '../../../../src/api/index.mts';
import { REALTIME_ENTRIES } from '../../../../src/api/services/entries-realtime.mts';
import { partnerBots, type PartnerRow } from '../../../../src/schema.mts';
import { PARTNER_REALTIME, REALTIME_PRESENCE } from '../../../../src/services/realtime-provider.mts';
import type { RealtimePresence } from '../../../../src/services/realtime.mts';
import { insertClaim } from '../../../support/campaigns.mts';
import { type ApiApp, apiApp, TENANT } from '../../../support/partner-api.mts';

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
let online: string[];

/** Presence in memory: the actors of `online` are online now, and no minute holds anyone. */
const presence: RealtimePresence = {
  online: () => Promise.resolve(online.map((actorId) => ({ actorId, meta: {} }))),
  slots: () => Promise.resolve([]),
};

beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  online = [];
  t.app.instance(REALTIME_PRESENCE, presence);
});
afterEach(async () => {
  await t.close();
});

async function botOf(of: PartnerRow, name: string): Promise<string> {
  const [row] = await t.db
    .insert(partnerBots)
    .values({ tenantId: TENANT, partnerId: of.id, state: 'active', name, suggestedUsername: `${name.toLowerCase()}_bot`, createdBy: of.ownerId })
    .returning({ id: partnerBots.id });
  return row?.id as string;
}

describe('GET /v1/partner/realtime', () => {
  it('counts the users of the partner of the key online now', async () => {
    const write = await t.key(partner, owner);
    const link = (await (await t.call('/v1/partner/links', { bearer: write, json: { name: 'Spring' } })).json()).id as string;
    const ours = await insertClaim(t.db, partner, { linkId: link, day: '2026-03-01' });
    const rival = await t.partner((await t.signUp('rival')).userId, 'rival');
    const rivalLink = (await (await t.call('/v1/partner/links', { bearer: await t.key(rival, rival.ownerId), json: { name: 'Other' } })).json()).id as string;
    const theirs = await insertClaim(t.db, rival, { linkId: rivalLink, day: '2026-03-01' });
    online = [ours, theirs];
    const res = await t.call('/v1/partner/realtime', { bearer: await t.key(partner, owner, 'read') });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ available: true, now: 1, sources: { link: [{ label: 'Spring', users: 1 }] } });
  });

  it('narrows to the links of a bot of the partner and answers 404 to the bot of another partner', async () => {
    const key = await t.key(partner, owner, 'read');
    const own = await botOf(partner, 'Night');
    const mine = await t.call(`/v1/partner/realtime?bot=${own}`, { bearer: key });
    expect([mine.status, (await mine.json()).now]).toEqual([200, 0]);
    const foreign = await botOf(await t.partner((await t.signUp('rival')).userId, 'rival'), 'Rival');
    const res = await t.call(`/v1/partner/realtime?bot=${foreign}`, { bearer: key });
    expect([res.status, (await res.json()).error.code]).toEqual([404, 'partners.bot.unknown']);
  });

  it('answers 404 to a member without overview.read', async () => {
    const person = (await t.signUp('member')).userId;
    await t.member(partner, person, ['links.read']);
    const res = await t.call('/v1/partner/realtime', { bearer: await t.key(partner, person, 'read') });
    expect(res.status).toBe(404);
  });
});

describe('Realtime group binding', () => {
  it('builds a route and a tool for the realtime entry', () => {
    const api = t.app.get(PARTNER_API);
    expect(REALTIME_ENTRIES.filter((e) => api.catalogue.tool(e.tool) === undefined).map((e) => e.tool)).toEqual([]);
  });

  it('leaves the group out of an app without the realtime service', () => {
    const without = { has: (bound: { key: unknown }) => bound.key !== PARTNER_REALTIME.key && t.app.has(bound as never), get: (bound: never) => t.app.get(bound) } as unknown as Container;
    expect(partnerApiEntries(without).map((e) => e.tool)).not.toContain('realtime_get');
    expect(partnerApiEntries(t.app).map((e) => e.tool)).toContain('realtime_get');
  });
});
