// The twin route of the Realtime page: the bot filter takes only a bot of the partner of the
// session.
import { twinRoutes } from '@launchwrighthq/console';
import { buildHonoApp } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountRealtimeTwins } from '../../../src/http/realtime.mts';
import { PARTNER_KIND, PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { partnerBots } from '../../../src/schema.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
let call: (path: string, jar: Jar) => Promise<Response>;

beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  const hono = buildHonoApp(t.app, [twinRoutes(t.app, { kind: PARTNER_KIND, module: 'partners' }, mountRealtimeTwins)]);
  call = (path, jar) => Promise.resolve(hono.request(`https://${PARTNER_HOST}${path}`, { headers: new Headers(jar.headers()) }));
});
afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(link.url))).jar;
}

async function botOf(of: PartnerRow, createdBy: string, name: string): Promise<string> {
  const [row] = await t.db
    .insert(partnerBots)
    .values({ tenantId: TENANT, partnerId: of.id, state: 'active', name, suggestedUsername: `${name.toLowerCase()}_bot`, createdBy })
    .returning({ id: partnerBots.id });
  return row?.id as string;
}

describe('GET /v1/partner-console/realtime', () => {
  it('answers for a bot of the partner of the session', async () => {
    const own = await botOf(partner, owner.userId, 'Night');
    const res = await call(`/v1/partner-console/realtime?bot=${own}`, await session(owner.userId));
    expect(res.status).toBe(200);
    expect((await res.json()).available).toBe(false);
  });

  it('answers 404 to the bot of another partner', async () => {
    const rival = await t.signUp('rival');
    const foreign = await botOf(await t.partner(rival.userId, 'rival'), rival.userId, 'Rival');
    const res = await call(`/v1/partner-console/realtime?bot=${foreign}`, await session(owner.userId));
    expect([res.status, (await res.json()).error.code]).toEqual([404, 'partners.bot.unknown']);
  });
});
