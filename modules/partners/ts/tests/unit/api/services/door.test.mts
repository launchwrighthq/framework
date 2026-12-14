// The door of the partner API on HTTP: the status of each refusal, the hourly limits per cost
// class, and the leaves that a key acts with.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API_ACCESS } from '../../../../src/api/index.mts';
import { PARTNERS, type PartnerRow } from '../../../../src/index.mts';
import { type ApiApp, apiApp, SYSTEM, TENANT } from '../../../support/partner-api.mts';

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

const codeOf = async (res: Response): Promise<[number, string]> => [res.status, ((await res.json()) as { error: { code: string } }).error.code];

describe('partnerApiGuard', () => {
  it('answers 401 without a key and with an unknown key', async () => {
    expect(await codeOf(await t.call('/v1/partner/links'))).toEqual([401, 'partners.api.key.missing']);
    const unknown = await t.call('/v1/partner/links', { bearer: `lwp_${'A'.repeat(43)}` });
    expect([unknown.status, unknown.headers.get('www-authenticate')]).toEqual([401, 'Bearer error="invalid_token"']);
  });

  it('answers 401 to every key while the API switch is off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNER_API_ACCESS).set(partner, { enabled: false }, SYSTEM);
    expect(await codeOf(await t.call('/v1/partner/links', { bearer: key }))).toEqual([401, 'partners.api.off']);
  });

  it('answers 403 when the partner is switched off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNERS).setActive(TENANT, partner.id, { active: false }, SYSTEM);
    expect(await codeOf(await t.call('/v1/partner/links', { bearer: key }))).toEqual([403, 'partners.api.inactive']);
  });
});

describe('entryGate', () => {
  it('answers 404 to a read key on a write route', async () => {
    const key = await t.key(partner, owner, 'read');
    expect((await t.call('/v1/partner/links', { bearer: key })).status).toBe(200);
    expect(await codeOf(await t.call('/v1/partner/links', { bearer: key, json: { name: 'Spring' } }))).toEqual([404, 'http.not_found']);
  });

  it('answers 404 to a key whose person lacks the leaf of the route', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['goals.read']);
    const key = await t.key(partner, member);
    expect((await t.call('/v1/partner/goals', { bearer: key })).status).toBe(200);
    expect(await codeOf(await t.call('/v1/partner/links', { bearer: key }))).toEqual([404, 'http.not_found']);
  });

  it('answers 429 with retry-after past the hourly limit of a cost class', async () => {
    const light = 2;
    await t.app.get(PARTNER_API_ACCESS).set(partner, { lightPerHour: light }, SYSTEM);
    const key = await t.key(partner, owner);
    for (let i = 0; i < light; i += 1) expect((await t.call('/v1/partner/links', { bearer: key })).status).toBe(200);
    const over = await t.call('/v1/partner/links', { bearer: key });
    expect([over.status, Number(over.headers.get('retry-after')) > 0]).toEqual([429, true]);
    // Each class counts in its own bucket, so a write still passes.
    expect((await t.call('/v1/partner/links', { bearer: key, json: { name: 'Spring' } })).status).toBe(200);
  });

  it('shares the limit of a partner between its keys', async () => {
    await t.app.get(PARTNER_API_ACCESS).set(partner, { lightPerHour: 1 }, SYSTEM);
    expect((await t.call('/v1/partner/links', { bearer: await t.key(partner, owner) })).status).toBe(200);
    expect((await t.call('/v1/partner/links', { bearer: await t.key(partner, owner) })).status).toBe(429);
  });

  it('opens the bucket again after the hour', async () => {
    await t.app.get(PARTNER_API_ACCESS).set(partner, { lightPerHour: 1 }, SYSTEM);
    const key = await t.key(partner, owner);
    await t.call('/v1/partner/links', { bearer: key });
    await t.clock.advance(3_600_000);
    expect((await t.call('/v1/partner/links', { bearer: key })).status).toBe(200);
  });
});

describe('GET /v1/partner/me', () => {
  it('names the person of the key, its access and the leaves it acts with', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['links.read', 'links.write']);
    const body = await (await t.call('/v1/partner/me', { bearer: await t.key(partner, member, 'read') })).json();
    expect(body).toMatchObject({ partner: { slug: 'acme' }, caller: { personId: member, role: 'member', access: 'read', via: 'api-key', leaves: ['links.read'] } });
  });
});
