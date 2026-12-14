import { users } from '@launchwrighthq/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LinkGoalPrompt, LinkRow, PartnerRow } from '../../../src/schema.mts';
import { checkGateCounter, counterOptions } from '../../../src/services/counters.mts';
import { PARTNER_LINKS, PARTNER_PROMPTS, USAGE_COUNTERS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let plays: number;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  plays = 0;
  t.app.get(USAGE_COUNTERS).register({ name: 'plays', label: 'Plays', read: async () => plays });
});
afterEach(async () => {
  await t.close();
});

const promptLink = (goalPrompt: LinkGoalPrompt): Promise<LinkRow> => t.app.get(PARTNER_LINKS).create(partner, { name: 'Prompt', goalPrompt }, { ...SYSTEM, userId: partner.ownerId });

async function joined(link: LinkRow): Promise<string> {
  const visitor = await t.arrive(`/?ref=${link.token}`);
  return t.join('friend', visitor.cookie);
}

describe('checkGateCounter', () => {
  it('takes a registered counter and refuses an unknown one', () => {
    const prompt: LinkGoalPrompt = { ask: 'email', perDay: 1, rank: 0, gate: { counter: 'plays', atLeast: 3 } };
    const counters = t.app.get(USAGE_COUNTERS);
    expect(checkGateCounter(counters, prompt)).toEqual(prompt);
    expect(checkGateCounter(counters, null)).toBeNull();
    expect(() => checkGateCounter(counters, { ...prompt, gate: { counter: 'minutes', atLeast: 1 } })).toThrow(expect.objectContaining({ code: 'partners.link.goal_prompt_counter' }));
    expect(counterOptions(counters)).toEqual([{ name: 'plays', label: 'Plays' }]);
  });
});

describe('GoalPromptService.due', () => {
  it('holds the prompt back until the counter reaches the threshold', async () => {
    const link = await promptLink({ ask: 'email', perDay: 2, rank: 1, gate: { counter: 'plays', atLeast: 3 } });
    const userId = await joined(link);
    const prompts = t.app.get(PARTNER_PROMPTS);
    plays = 2;
    expect(await prompts.due(TENANT, userId)).toBeNull();
    plays = 3;
    expect(await prompts.due(TENANT, userId)).toEqual({ ask: 'email', perDay: 2, rank: 1, linkId: link.id, gate: { counter: 'plays', label: 'Plays', value: 3, atLeast: 3 } });
  });

  it('ends the prompt once the user did what it asks', async () => {
    const link = await promptLink({ ask: 'email', perDay: 1, rank: 0, gate: null });
    const userId = await joined(link);
    expect((await t.app.get(PARTNER_PROMPTS).due(TENANT, userId))?.ask).toBe('email');
    await t.db.update(users).set({ email: 'friend@example.com' }).where(eq(users.id, userId));
    expect(await t.app.get(PARTNER_PROMPTS).due(TENANT, userId)).toBeNull();
  });

  it('gives no prompt to a user of no partner', async () => {
    const other = (await t.signUp('stranger')).userId;
    expect(await t.app.get(PARTNER_PROMPTS).due(TENANT, other)).toBeNull();
  });
});
