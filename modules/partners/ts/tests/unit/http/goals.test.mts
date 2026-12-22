// The twin routes of the Goals page, for the member and for the operator.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { PARTNER_TERMS } from '../../../src/services/payouts-setup.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
let jar: Jar;
beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  jar = (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, owner.userId)).url))).jar;
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

describe('POST /v1/partner-console/goals', () => {
  it('adds a goal that the list then shows with its users', async () => {
    const res = await kind('/goals', { name: 'Two shows', condition: { kind: 'content_consumed', params: { count: 2, percent: 90 } } });
    expect(await res.json()).toMatchObject({ number: 1, met: 0, locked: false });
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: owner.userId, kind: 'goal.1' });
    expect((await (await kind('/goals')).json()).rows).toMatchObject([{ number: 1, name: 'Two shows', met: 1, locked: true }]);
  });
});

describe('PATCH /v1/partner-console/goals/:number', () => {
  it('answers 409 to a new condition of a met goal', async () => {
    await kind('/goals', { name: 'Email', condition: { kind: 'email_added' } });
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: owner.userId, kind: 'goal.1' });
    const res = await kind('/goals/1', { condition: { kind: 'telegram_linked' } }, 'PATCH');
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.goal.locked']);
  });
});

describe('DELETE /v1/console/partners/:slug/goals/:number', () => {
  it('removes a goal through the operator route', async () => {
    await kind('/goals', { name: 'Email', condition: { kind: 'email_added' } });
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.write']);
    const res = await t.call('/v1/console/partners/acme/goals/1', { token: op.token, method: 'DELETE' });
    expect(await res.json()).toEqual({ deleted: true });
  });
});

describe('GET /v1/partner-console/goals/conditions', () => {
  it('lists the conditions with the schema of their parameters', async () => {
    const rows = (await (await kind('/goals/conditions')).json()).rows as Array<{ name: string; params: { properties?: Record<string, unknown> } }>;
    expect(Object.keys(rows.find((r) => r.name === 'content_consumed')?.params.properties ?? {})).toEqual(['count', 'percent']);
  });
});

describe('a goal with a price', () => {
  const answer = async (res: Response) => [res.status, (await res.json()).error?.code];

  beforeEach(async () => {
    await kind('/goals', { name: 'Email', condition: { kind: 'email_added' } });
    await t.app.get(PARTNER_TERMS).set(partner, { model: 'cpa', goalPrices: { '1': 600 } }, SYSTEM);
  });

  it('answers 409 to a new condition and to the removal in the partner console', async () => {
    expect(await answer(await kind('/goals/1', { condition: { kind: 'telegram_linked' } }, 'PATCH'))).toEqual([409, 'partners.goal.priced']);
    expect(await answer(await kind('/goals/1', undefined, 'DELETE'))).toEqual([409, 'partners.goal.priced']);
    expect((await (await kind('/goals')).json()).rows).toMatchObject([{ number: 1, condition: { kind: 'email_added' }, priced: true }]);
  });

  it('holds an operator in a Log in as session to the rule of the partner', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.login_as', 'partners.write']);
    const link = await t.app.get(PARTNER_SIGN_IN).loginAs(partner, { userId: op.userId, tenantId: TENANT, via: 'session' });
    const as = (await t.enter(tokenOf(link.url))).jar;
    expect(await answer(await t.call('/v1/partner-console/goals/1', { host: PARTNER_HOST, jar: as, method: 'DELETE' }))).toEqual([409, 'partners.goal.priced']);
  });

  it('removes it and its price through the operator route', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.write']);
    const res = await t.call('/v1/console/partners/acme/goals/1', { token: op.token, method: 'DELETE' });
    expect([res.status, await res.json()]).toEqual([200, { deleted: false }]);
    expect(await t.app.get(PARTNER_TERMS).latest(partner.id)).toMatchObject({ goalPrices: {}, actorId: op.userId });
  });
});
