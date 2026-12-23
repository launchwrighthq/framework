// The capture route: the client posts the referral of the page that a visitor arrived on, and the
// visitor row of the `auth` visitor cookie holds it, first touch wins.
import { requestTenant, VISITORS } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { CapturedLink } from '../client/services/parse.mts';
import { LINK_DETAILS } from '../services/link-details.mts';
import { REFERRAL_CAPTURE } from '../tokens.mts';
import { parseInput } from './shared.mts';

/** An arrival: `kind` names a capture adapter, and each other field is a short text that the adapter reads. */
const arrivalInput = z
  .object({ kind: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/) })
  .catchall(z.string().max(4000))
  .refine((a) => Object.keys(a).length <= 12, { message: 'has more than 12 fields' });

/**
 * `POST /v1/referrals/capture` `{ kind, ...fields }`: holds the referral of the arrival on the
 * visitor of the cookie, and sets a new visitor cookie when the request has none. The answer names
 * the outcome: `captured`, `none` (no referral or a turned-off adapter), `unknown_link` or `taken`
 * (the visitor holds a referral or has a user). `target` is what the link of this arrival opens, or
 * null for the main page.
 */
export async function postCapture({ ctx, input }: HandlerArgs): Promise<Response> {
  const arrival = parseInput(arrivalInput, input);
  const tenantId = requestTenant(ctx);
  if (tenantId === undefined) throw new HttpError(400, 'referrals.tenant.missing', 'The request names no tenant');
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  const { outcome, link } = await ctx.get(REFERRAL_CAPTURE).arrive(tenantId, visitor.id, arrival);
  const target = link !== null && ctx.container.has(LINK_DETAILS) ? await ctx.get(LINK_DETAILS).target(link) : null;
  const answer: CapturedLink = { outcome, target };
  const res = Response.json(answer, { headers: { 'cache-control': 'no-store' } });
  if (cookie.setCookie !== undefined) res.headers.append('set-cookie', cookie.setCookie);
  return res;
}
