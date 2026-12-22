// The usage counters of the product and the goal prompt of a link. A link may hold back its goal
// prompt until a registered counter of the user reaches a threshold. The app asks which prompt is
// due for its user: none once the user did what the prompt asks.
import { asTenant, type Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { type LinkGoalPrompt, links } from '../schema.mts';
import { partnerError } from './errors.mts';
import { attributionOf } from './facts.mts';
import type { ContentTarget, GoalCondition, UsageCounter } from './registries.mts';

/** The goal condition that is met once the user did what a prompt asks. */
export const PROMPT_DONE: Readonly<Record<LinkGoalPrompt['ask'], string>> = { pwa: 'pwa_installed', email: 'email_added', telegram: 'telegram_linked' };

/** A goal prompt that the app shows now. */
export interface DuePrompt {
  ask: LinkGoalPrompt['ask'];
  perDay: number;
  rank: number;
  linkId: string;
  /** The gate that the user passed, or null for a prompt without a gate. */
  gate: { counter: string; label: string; value: number; atLeast: number } | null;
}

/** The goal prompt of a link write when its gate names a registered counter, else 400 `partners.link.goal_prompt_counter`. */
export function checkGateCounter(counters: NamedRegistry<UsageCounter>, prompt: LinkGoalPrompt | null): LinkGoalPrompt | null {
  const name = prompt?.gate?.counter;
  if (name !== undefined && counters.find(name) === undefined) {
    throw partnerError(400, 'partners.link.goal_prompt_counter', `No usage counter ${name}.`, { counter: name });
  }
  return prompt;
}

/** The registered counters, for the counter picker of the link dialog. */
export const counterOptions = (counters: NamedRegistry<UsageCounter>): Array<{ name: string; label: string }> => counters.list().map((c) => ({ name: c.name, label: c.label }));

export interface PromptDeps {
  counters: NamedRegistry<UsageCounter>;
  conditions: NamedRegistry<GoalCondition>;
  targets: NamedRegistry<ContentTarget>;
}

export class GoalPromptService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PromptDeps,
  ) {}

  /**
   * The goal prompt of the link that brought the user, or null. Null when the link has none, the
   * user did what it asks, or its gate counter is below the threshold. A counter that the product
   * no longer registers keeps the prompt back.
   */
  async due(tenantId: string, userId: string): Promise<DuePrompt | null> {
    const found = await attributionOf(this.db, tenantId, userId);
    if (found === null) return null;
    const [link] = await this.db.select({ prompt: links.goalPrompt }).from(links).where(eq(links.id, found.linkId)).limit(1);
    const prompt = link?.prompt ?? null;
    if (prompt === null) return null;
    const done = this.deps.conditions.find(PROMPT_DONE[prompt.ask]);
    const ctx = { db: this.db, tenantId, partnerId: found.partnerId, userId, targets: this.deps.targets };
    if (done !== undefined && (await asTenant(tenantId, () => done.met(ctx, {})))) return null;
    const base = { ask: prompt.ask, perDay: prompt.perDay, rank: prompt.rank, linkId: found.linkId };
    if (prompt.gate === null) return { ...base, gate: null };
    const counter = this.deps.counters.find(prompt.gate.counter);
    if (counter === undefined) return null;
    const value = await asTenant(tenantId, () => counter.read({ db: this.db, tenantId }, userId));
    if (value < prompt.gate.atLeast) return null;
    return { ...base, gate: { counter: counter.name, label: counter.label, value, atLeast: prompt.gate.atLeast } };
  }
}
