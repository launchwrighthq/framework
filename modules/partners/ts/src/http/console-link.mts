// The app side of the partner console: whether the signed-in user may open it, and a one-time
// link that opens it.
import { rbacActor } from '@launchwrighthq/api';
import type { HandlerArgs } from '@launchwrighthq/http';
import { PARTNER_SIGN_IN, PARTNERS } from '../tokens.mts';

/**
 * `POST /v1/partners/console-link`: a 5 min link to the partner console for an owner or a live
 * member of an active partner. Any other user gets 404 `partners.partner.none`. The mint counts in
 * the `mint` rate of the console kind, per user.
 */
export async function postConsoleLink({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = rbacActor(ctx);
  const link = await ctx.get(PARTNER_SIGN_IN).forUser(actor.tenantId, actor.userId, { rateKey: actor.userId });
  return { url: link.url, expiresAt: link.expiresAt.toISOString(), slug: link.partner.slug, role: link.role };
}

/** `GET /v1/partners/me`: `partnerConsole` is true for an owner or a live member of an active partner. */
export async function getPartnerMe({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = rbacActor(ctx);
  const found = await ctx.get(PARTNERS).ofUser(actor.tenantId, actor.userId);
  if (found === null) return { partnerConsole: false, role: null, slug: null, name: null };
  return { partnerConsole: true, role: found.role, slug: found.partner.slug, name: found.partner.name };
}
