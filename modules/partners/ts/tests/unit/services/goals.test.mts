import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { goals, type PartnerRow } from '../../../src/schema.mts';
import { GOALS_MAX } from '../../../src/services/goals.mts';
import { GOAL_GUARDS, PARTNER_FACTS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { PARTNER_TERMS } from '../../../src/services/payouts-setup.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

const service = () => t.app.get(PARTNER_GOALS);
const create = (name: string, kind: string, params?: Record<string, unknown>) => service().create(partner, { name, condition: { kind, ...(params !== undefined ? { params } : {}) } }, SYSTEM);
const price = (goalPrices: Record<string, number>) => t.app.get(PARTNER_TERMS).set(partner, { model: 'cpa', goalPrices }, SYSTEM);
const meet = (number: number) => t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: partner.ownerId, kind: `goal.${number}` });

describe('GoalService.create', () => {
  it('numbers the goals and parses the parameters of the condition', async () => {
    const first = await create('Listened', 'content_consumed', { count: 3, percent: 80 });
    const second = await create('Email', 'email_added');
    expect([first.number, first.condition, second.number, second.condition]).toEqual([1, { kind: 'content_consumed', params: { count: 3, percent: 80 } }, 2, { kind: 'email_added', params: {} }]);
  });

  it('refuses an unknown condition and wrong parameters', async () => {
    await expect(create('Odd', 'watched_series')).rejects.toMatchObject({ status: 400, code: 'partners.goal.condition' });
    await expect(create('Odd', 'content_consumed', { count: 0, percent: 80 })).rejects.toMatchObject({ code: 'partners.goal.condition' });
  });

  it('refuses a second goal of one condition', async () => {
    await create('Email', 'email_added');
    await expect(create('Email again', 'email_added')).rejects.toMatchObject({ status: 409, code: 'partners.goal.duplicate' });
  });

  it('refuses a goal over the cap', async () => {
    for (let i = 1; i <= GOALS_MAX; i += 1) await create(`Paid ${i}`, 'paid_amount', { minor: i * 100, currency: 'USD' });
    await expect(create('One more', 'paid')).rejects.toMatchObject({ code: 'partners.goal.cap' });
  });
});

describe('GoalService.update', () => {
  it('changes the condition of a goal that nobody met', async () => {
    await create('Email', 'email_added');
    expect((await service().update(partner, 1, { condition: { kind: 'telegram_linked' } }, SYSTEM)).condition.kind).toBe('telegram_linked');
  });

  it('renames a met goal and refuses a new condition', async () => {
    await create('Email', 'email_added');
    await meet(1);
    expect((await service().update(partner, 1, { name: 'Mail' }, SYSTEM)).name).toBe('Mail');
    await expect(service().update(partner, 1, { condition: { kind: 'paid' } }, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.goal.locked' });
  });
});

describe('GoalService.remove', () => {
  it('deletes an unmet goal so its number comes back', async () => {
    await create('Email', 'email_added');
    expect(await service().remove(partner, 1, SYSTEM)).toEqual({ deleted: true });
    expect((await create('Paid', 'paid')).number).toBe(1);
  });

  it('keeps the row of a met goal with removed_at', async () => {
    await create('Email', 'email_added');
    await meet(1);
    expect(await service().remove(partner, 1, SYSTEM)).toEqual({ deleted: false });
    expect((await t.db.select().from(goals))[0]?.removedAt).not.toBeNull();
    expect((await create('Paid', 'paid')).number).toBe(2);
  });

  it('refuses a goal that a guard needs', async () => {
    t.app.get(GOAL_GUARDS).register({ name: 'integrations', blockers: async (_tx, goal) => (goal.number === 1 ? ['Tracker A'] : []) });
    await create('Email', 'email_added');
    await expect(service().remove(partner, 1, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.goal.needed', context: expect.objectContaining({ blockers: ['Tracker A'] }) });
  });
});

describe('a goal with a price', () => {
  beforeEach(async () => {
    await create('Email', 'email_added');
    await price({ '1': 600 });
  });

  it('refuses a new condition and the removal of the partner, and takes a new name', async () => {
    await expect(service().update(partner, 1, { condition: { kind: 'paid' } }, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.goal.priced' });
    await expect(service().remove(partner, 1, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.goal.priced' });
    expect(await service().update(partner, 1, { name: 'Mail', condition: { kind: 'email_added' } }, SYSTEM)).toMatchObject({ name: 'Mail', priced: true });
    expect(await service().list(partner.id)).toMatchObject([{ number: 1, name: 'Mail', condition: { kind: 'email_added' }, priced: true, locked: false }]);
  });

  it('gives its condition back to the partner once the price ends', async () => {
    await price({});
    expect(await service().update(partner, 1, { condition: { kind: 'paid' } }, SYSTEM)).toMatchObject({ condition: { kind: 'paid' }, priced: false });
  });

  it('takes a new condition from staff', async () => {
    expect((await service().update(partner, 1, { condition: { kind: 'paid' } }, SYSTEM, { staff: true })).condition.kind).toBe('paid');
  });

  it('ends its price in a new terms version when staff remove it, and keeps its number', async () => {
    await create('Telegram', 'telegram_linked');
    await price({ '1': 600, '2': 900 });
    await service().remove(partner, 2, SYSTEM, { staff: true });
    const [latest, before] = await t.app.get(PARTNER_TERMS).history(partner.id);
    expect([latest?.goalPrices, before?.goalPrices]).toEqual([{ '1': 600 }, { '1': 600, '2': 900 }]);
    expect(latest).toMatchObject({ model: 'cpa', actorId: SYSTEM.userId });
    expect(await create('Paid', 'paid')).toMatchObject({ number: 3, priced: false });
  });

  it('keeps the price when a guard refuses the removal', async () => {
    t.app.get(GOAL_GUARDS).register({ name: 'tracker', blockers: async () => ['Tracker A'] });
    await expect(service().remove(partner, 1, SYSTEM, { staff: true })).rejects.toMatchObject({ code: 'partners.goal.needed' });
    expect((await t.app.get(PARTNER_TERMS).latest(partner.id))?.goalPrices).toEqual({ '1': 600 });
  });

  it('gives a new goal no number that the terms still price', async () => {
    await price({ '1': 600, '4': 900 });
    expect(await create('Paid', 'paid')).toMatchObject({ number: 5, priced: false });
  });
});
