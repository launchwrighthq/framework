import { users } from '@launchwrighthq/auth/schema';
import { REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, goals, type LinkRow, type PartnerRow } from '../../../src/schema.mts';
import { GOAL_EVALUATOR, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let link: LinkRow;
let userId: string;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  link = await t.link(partner);
  userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
});
afterEach(async () => {
  await t.close();
});

const goalFacts = async (): Promise<string[]> => (await t.db.select({ kind: facts.kind }).from(facts).where(eq(facts.userId, userId))).map((r) => r.kind).filter((k) => k.startsWith('goal.'));

describe('GoalEvaluator.evaluateUser', () => {
  it('writes the fact of each goal that holds, locks it and confirms the claim', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Email', condition: { kind: 'email_added' } }, SYSTEM);
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Paid', condition: { kind: 'paid' } }, SYSTEM);
    expect(await t.app.get(GOAL_EVALUATOR).evaluateUser(TENANT, userId)).toEqual([]);
    await t.db.update(users).set({ email: 'friend@example.com' }).where(eq(users.id, userId));
    expect(await t.app.get(GOAL_EVALUATOR).evaluateUser(TENANT, userId)).toEqual([1]);
    expect(await t.app.get(GOAL_EVALUATOR).evaluateUser(TENANT, userId)).toEqual([]);
    expect(await goalFacts()).toEqual(['goal.1']);
    const rows = await t.db.select({ number: goals.number, lockedAt: goals.lockedAt }).from(goals);
    expect(rows.map((r) => [r.number, r.lockedAt !== null])).toEqual(expect.arrayContaining([[1, true], [2, false]]));
    expect((await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId))?.state).toBe('confirmed');
  });

  it('meets a content goal through the progress reader of the product', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Two shows', condition: { kind: 'content_consumed', params: { count: 2, percent: 90 } } }, SYSTEM);
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Three shows', condition: { kind: 'content_consumed', params: { count: 3, percent: 90 } } }, SYSTEM);
    expect(await t.app.get(GOAL_EVALUATOR).evaluateUser(TENANT, userId)).toEqual([1]);
  });

  it('gives null for a user of no partner', async () => {
    expect(await t.app.get(GOAL_EVALUATOR).evaluateUser(TENANT, (await t.signUp('stranger')).userId)).toBeNull();
  });
});

describe('GoalEvaluator.sweep', () => {
  it('evaluates the users with a fact since a time', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Email', condition: { kind: 'email_added' } }, SYSTEM);
    await t.db.update(users).set({ email: 'friend@example.com' }).where(eq(users.id, userId));
    expect(await t.app.get(GOAL_EVALUATOR).sweep(new Date(0))).toBe(1);
    expect(await goalFacts()).toEqual(['goal.1']);
  });
});
