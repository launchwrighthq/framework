// The browser pixels of the app: the pixels of the partner of the session user, with the events
// that the browser fires, each event once.
import { rbacActor } from '@launchwrighthq/api';
import type { HandlerArgs } from '@launchwrighthq/http';
import { PARTNER_APP_PIXELS } from '../services/registries-tokens.mts';

/**
 * `GET /v1/partners/pixels`: each pixel integration of the partner that brought the user, with its
 * vendor ids, its page call and the events that no earlier call gave. A user of no partner gets none.
 */
export async function getPendingPixels({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = rbacActor(ctx);
  return { pixels: await ctx.get(PARTNER_APP_PIXELS).pending(actor.tenantId, actor.userId) };
}
