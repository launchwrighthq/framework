// The browser pixels of the app: the pixels of the partner of the session user with the events that
// the browser fires, each event once, and the browser ids that the server events carry.
import { rbacActor } from '@launchwrighthq/api';
import { requestTenant, VISITORS } from '@launchwrighthq/auth';
import type { HandlerArgs } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { BROWSER_ID_NAMES, type BrowserIdName, type BrowserIds } from '../schema.mts';
import { partnerError } from '../services/errors.mts';
import { PARTNER_BROWSER_IDS } from '../services/integrations-tokens.mts';
import { PARTNER_APP_PIXELS } from '../services/registries-tokens.mts';

/**
 * `GET /v1/partners/pixels`: each pixel integration of the partner that brought the user, with its
 * vendor ids, its page call and the events that no earlier call gave. A user of no partner gets none.
 */
export async function getPendingPixels({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = rbacActor(ctx);
  return { pixels: await ctx.get(PARTNER_APP_PIXELS).pending(actor.tenantId, actor.userId) };
}

/** A browser id as a vendor writes it: 256 characters at most, printable and with no space. */
const browserId = z.string().regex(/^[\x21-\x7e]{1,256}$/);
const idsInput = z.strictObject(Object.fromEntries(BROWSER_ID_NAMES.map((name) => [name, browserId.optional()])) as Record<BrowserIdName, z.ZodOptional<typeof browserId>>);

/**
 * `POST /v1/partners/pixels/ids`: stores the browser ids of the visitor, and of its user when it has
 * one. The server events of the ad networks carry them. An id that the body leaves out stays.
 */
export async function postPixelIds({ ctx, input }: HandlerArgs): Promise<Response> {
  const parsed = idsInput.safeParse(input ?? {});
  if (!parsed.success) throw partnerError(400, 'partners.pixels.ids', 'A browser id has a known name and 1 to 256 characters without a space.', { field: parsed.error.issues[0]?.path.join('.') ?? '' }, parsed.error);
  const session = ctx.actor?.userId === undefined ? null : rbacActor(ctx);
  const tenantId = session?.tenantId ?? requestTenant(ctx);
  if (tenantId === undefined) throw partnerError(400, 'partners.tenant.missing', 'The request names no tenant');
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  await ctx.get(PARTNER_BROWSER_IDS).record(tenantId, visitor.id, session?.userId ?? visitor.userId, parsed.data as BrowserIds);
  const res = Response.json({ stored: true }, { headers: { 'cache-control': 'no-store' } });
  if (cookie.setCookie !== undefined) res.headers.append('set-cookie', cookie.setCookie);
  return res;
}
