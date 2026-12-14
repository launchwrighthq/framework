// The goal prompt of the app: what the app asks of a user who came through a partner link.
import { rbacActor } from '@launchwrighthq/api';
import type { HandlerArgs } from '@launchwrighthq/http';
import { PARTNER_PROMPTS } from '../services/registries-tokens.mts';

/**
 * `GET /v1/partners/prompt`: the goal prompt of the link of the user when it is due, else null. A
 * prompt waits for its usage counter and ends once the user did what it asks.
 */
export async function getGoalPrompt({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = rbacActor(ctx);
  return { prompt: await ctx.get(PARTNER_PROMPTS).due(actor.tenantId, actor.userId) };
}
