// The API and apps page and the API docs page through their twin routes, and the API switch of a
// person with integrations.write and of an operator.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_KEYS_MAX, API_LIMITS } from '../../../../src/api/index.mts';
import type { PartnerRow } from '../../../../src/index.mts';
import { type ApiApp, apiApp, PARTNER_HOST } from '../../../support/partner-api.mts';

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

async function operator(leaves: string[]): Promise<string> {
  const op = await t.signUp(`operator-${leaves.join('-')}`);
  await t.grant(op.userId, leaves);
  return op.token;
}

describe('POST /v1/partner-console/api-keys', () => {
  it('shows a new key once and lists it without the key', async () => {
    const jar = await t.session(owner);
    const made = await (await t.call('/v1/partner-console/api-keys', { host: PARTNER_HOST, jar, json: { name: 'Tracker', access: 'write' } })).json();
    expect(made.row).toMatchObject({ name: 'Tracker', access: 'write', createdBy: owner, rotatable: true, prefix: made.key.slice(0, 12) });
    const list = await (await t.call('/v1/partner-console/api-keys', { host: PARTNER_HOST, jar })).json();
    expect([list.max, list.rows.map((r: { id: string }) => r.id), JSON.stringify(list).includes(made.key)]).toEqual([API_KEYS_MAX, [made.row.id], false]);
    expect((await t.call('/v1/partner/links', { bearer: made.key })).status).toBe(200);
  });

  it('refuses an operator: a key acts as a person of the partner', async () => {
    const token = await operator(['partners.read', 'partners.write']);
    const res = await t.call(`/v1/console/partners/${partner.slug}/api-keys`, { token, json: { name: 'Ops' } });
    expect([res.status, (await res.json()).error.code]).toEqual([403, 'partners.twin.read_only']);
  });
});

describe('GET /v1/partner-console/api-docs', () => {
  it('gives a member the routes of its own leaves', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['integrations.read', 'goals.read']);
    const body = await (await t.call('/v1/partner-console/api-docs', { host: PARTNER_HOST, jar: await t.session(member) })).json();
    const groups = body.groups.map((g: { label: string }) => g.label);
    expect([groups.includes('Goals'), groups.includes('Links')]).toEqual([true, false]);
    const route = body.groups.find((g: { group: string }) => g.group === 'goals').routes.find((r: { tool: string }) => r.tool === 'goals_list');
    expect(route).toMatchObject({ method: 'GET', path: '/v1/partner/goals', leaf: 'goals.read', cost: 'light', write: false });
  });
});

describe('PUT /api-access', () => {
  it('sets the switch and the limits that the API page shows', async () => {
    const token = await operator(['partners.read', 'partners.write']);
    const put = await t.call(`/v1/console/partners/${partner.slug}/api-access`, { token, method: 'PUT', json: { enabled: false, heavyPerHour: 500 } });
    expect(await put.json()).toEqual({ enabled: false, limits: { ...API_LIMITS, heavy: 500 } });
    const page = await (await t.call(`/v1/console/partners/${partner.slug}/api-access`, { token })).json();
    expect(page).toMatchObject({ enabled: false, mcpUrl: `https://${PARTNER_HOST}/mcp`, limits: { heavy: 500 } });
  });

  it('lets a person with integrations.write turn the API off and on, and the keys follow it', async () => {
    const key = await t.key(partner, owner);
    const jar = await t.session(owner);
    const off = await t.call('/v1/partner-console/api-access', { host: PARTNER_HOST, jar, method: 'PUT', json: { enabled: false } });
    expect(await off.json()).toEqual({ enabled: false, limits: API_LIMITS });
    expect((await t.call('/v1/partner/links', { bearer: key })).status).toBe(401);
    // The API and apps page still answers with the switch off.
    expect((await t.call('/v1/partner-console/api-keys', { host: PARTNER_HOST, jar })).status).toBe(200);
    await t.call('/v1/partner-console/api-access', { host: PARTNER_HOST, jar, method: 'PUT', json: { enabled: true } });
    expect((await t.call('/v1/partner/links', { bearer: key })).status).toBe(200);
  });

  it('refuses a member without integrations.write and a partner who sets a limit', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['integrations.read']);
    const reader = await t.call('/v1/partner-console/api-access', { host: PARTNER_HOST, jar: await t.session(member), method: 'PUT', json: { enabled: false } });
    expect(reader.status).toBe(403);
    const limit = await t.call('/v1/partner-console/api-access', { host: PARTNER_HOST, jar: await t.session(owner), method: 'PUT', json: { heavyPerHour: 5 } });
    expect([limit.status, (await limit.json()).error.code]).toEqual([403, 'partners.api.limits_operator']);
  });
});
