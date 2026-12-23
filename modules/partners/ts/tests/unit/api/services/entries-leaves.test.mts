// The leaves of the partner API entries against the console routes that run the same handlers: the
// partner leaf of an entry, and the operator leaf of its proxy tool.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isWrite, PARTNER_API } from '../../../../src/api/index.mts';
import type { PartnerRow } from '../../../../src/index.mts';
import { PARTNER_REQUEST_KINDS } from '../../../../src/services/payouts-setup.mts';
import { type ApiApp, apiApp, CONSOLE_HOST } from '../../../support/partner-api.mts';

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});
afterEach(async () => {
  await t.close();
});

const bare = (path: string): string => path.replace(/:[A-Za-z]+/g, ':x');

/** What the operator route at the same method and path asks for: one leaf, or none when no route answers there. */
function operatorRoutes(): Map<string, string> {
  const prefix = '/v1/console/partners/:slug';
  const out = new Map<string, string>();
  for (const r of t.routes) {
    const permission = (r.handler as { permission?: string | null } | undefined)?.permission;
    if (r.path.startsWith(prefix) && typeof permission === 'string') out.set(`${r.method} ${bare(r.path.slice(prefix.length))}`, permission);
  }
  return out;
}

describe('the operator leaf of a proxy tool', () => {
  it('equals the leaf of the console route with the same method and path', () => {
    const routes = operatorRoutes();
    const entries = t.app.get(PARTNER_API).entries.filter((e) => e.partnerOnly !== true);
    const pairs = entries.flatMap((e) => {
      const page = routes.get(`${e.method} ${bare(e.path)}`);
      return page === undefined ? [] : [{ tool: e.tool, leaf: e.operatorLeaf ?? (isWrite(e) ? 'partners.write' : 'partners.read'), page }];
    });
    expect(pairs.length).toBeGreaterThan(30);
    expect(pairs.filter((p) => p.leaf !== p.page)).toEqual([]);
  });
});

describe('a proxy tool of an operator', () => {
  it('needs the leaf of its console page, not partners.read alone', async () => {
    const { userId } = await t.signUp('reader');
    await t.grant(userId, ['partners.read']);
    const bearer = await t.operatorKey(userId, ['partners.read']);
    const call = (name: string) => t.rpc(CONSOLE_HOST, bearer, 'tools/call', { name, arguments: { slug: partner.slug } });
    expect((await call('partner_links_list')).body.result?.isError ?? false).toBe(false);
    const campaigns = (await call('partner_campaigns_list')).body;
    expect(campaigns.error !== undefined || campaigns.result.isError === true).toBe(true);
  });
});

describe('the partner leaf of an entry', () => {
  it('admits every kind of request to requests_withdraw', () => {
    const leaf = [t.app.get(PARTNER_API).entryOf('requests_withdraw')?.leaf ?? []].flat();
    expect(leaf).toEqual(expect.arrayContaining([...t.app.get(PARTNER_REQUEST_KINDS).list().map((k) => k.partnerLeaf), 'landings.write']));
  });

  it('needs integrations.read for the delivery log', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['events.read']);
    const bearer = await t.key(partner, member, 'read');
    expect([(await t.call('/v1/partner/deliveries', { bearer })).status, (await t.call('/v1/partner/events', { bearer })).status]).toEqual([404, 200]);
  });

  it('admits a campaign leaf to the tags', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['campaigns.read', 'campaigns.write']);
    const bearer = await t.key(partner, member);
    expect([(await t.call('/v1/partner/tags', { bearer, json: { name: 'Winter' } })).status, (await t.call('/v1/partner/tags', { bearer })).status]).toEqual([200, 200]);
  });
});

describe('POST /v1/partner/integrations', () => {
  it('says that the signing secret is in the console and holds no secret', async () => {
    const bearer = await t.key(partner, owner);
    const res = await t.call('/v1/partner/integrations', { bearer, json: { type: 'postbacks', name: 'Tracker', allLinks: true } });
    const body = await res.json();
    expect([res.status, body.secretInConsole, 'secret' in body]).toEqual([200, true, false]);
  });
});
