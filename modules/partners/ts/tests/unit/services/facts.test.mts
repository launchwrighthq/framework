import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, type PartnerRow } from '../../../src/schema.mts';
import { attributionOf } from '../../../src/services/facts.mts';
import { FACT_HOOKS, PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let userId: string;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  userId = (await t.signUp('reader')).userId;
});
afterEach(async () => {
  await t.close();
});

const record = (kind: string, subject?: string) => t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind, ...(subject !== undefined ? { subject } : {}) });

describe('FactService.record', () => {
  it('writes one fact per subject and nothing on a second write', async () => {
    expect(await record('user.paid', 'pay-1')).not.toBeNull();
    expect(await record('user.paid', 'pay-1')).toBeNull();
    expect(await record('user.paid', 'pay-2')).not.toBeNull();
    expect(await t.db.select().from(facts)).toHaveLength(2);
  });

  it('stores an empty subject for a kind of one fact per user', async () => {
    expect((await record('user.paid_first', 'pay-1'))?.subject).toBe('');
    expect(await record('user.paid_first', 'pay-2')).toBeNull();
  });

  it('takes a goal kind without an entry and refuses an unknown kind', async () => {
    expect((await record('goal.3'))?.kind).toBe('goal.3');
    await expect(record('series.watched')).rejects.toMatchObject({ code: 'partners.fact.kind' });
  });

  it('refuses a kind of one fact per user for a visitor with no user', async () => {
    await expect(t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: null, kind: 'user.registered' })).rejects.toMatchObject({ code: 'partners.fact.user' });
  });

  it('runs each fact hook once for a new fact only', async () => {
    const seen: string[] = [];
    t.app.get(FACT_HOOKS).register({
      name: 'test',
      recorded: async (_tx, f) => {
        seen.push(f.kind);
      },
    });
    await record('checkout.started', 'order-1');
    await record('checkout.started', 'order-1');
    expect(seen).toEqual(['checkout.started']);
  });
});

describe('attributionOf', () => {
  it('names the partner and the link of a user who joined through a partner link', async () => {
    const link = await t.link(partner);
    const visitor = await t.arrive(`/?ref=${link.token}&c=click-9`);
    const joined = await t.join('friend', visitor.cookie);
    expect(await attributionOf(t.db, TENANT, joined)).toMatchObject({ partnerId: partner.id, linkId: link.id, clickId: 'click-9' });
    expect(await attributionOf(t.db, TENANT, userId)).toBeNull();
  });
});
