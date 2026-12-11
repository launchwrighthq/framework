// The collect route of GA4 server mode: the page posts its events with `sendBeacon`, and the
// server sends them through `GA4` with the client id cookie and the cache session.
import { CACHE } from '@launchwrighthq/cache';
import { type HandlerArgs, HttpError, moduleRoutes, type ModuleRouteTable, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, CONFIG, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { redactAddress } from '../browser/index.mts';
import type { AnalyticsConfig } from '../config.mts';
import { type Ga4Config, GA4_SURFACES } from '../ga4/config.mts';
import { GA4_LIMITS } from '../ga4/services/catalogue.mts';
import type { Ga4SendContext, Ga4SendEvent } from '../services/ga4.mts';
import { clientIdKey, mintClientId, signClientId, verifiedClientId } from '../services/ga4-client-id.mts';
import { CLIENT_ID_COOKIE, consentOf, cookieClientId, gaClientId, requestCookie, type StreamSession } from '../services/ga4-cookies.mts';
import { firstSession, Ga4Sessions } from '../services/ga4-sessions.mts';
import { GA4 } from '../tokens.mts';

/** The id of the collect route, for `routes.analytics.disable` of a project. */
export const GA4_COLLECT_ROUTE = 'ga4.collect';

/** 2 years, in seconds: the life of cookie `lw_cid`. */
const CLIENT_ID_MAX_AGE_S = 2 * 365 * 24 * 60 * 60;

/** The body of the collect route. `at` is the event time in Unix milliseconds. */
export const ga4CollectBody = z.strictObject({
  surface: z.enum(GA4_SURFACES).optional(),
  /** The app user id that the page set with `setAnalyticsUser`. A signed-in request must send the id of its actor. */
  user_id: z.string().min(1).max(256).optional(),
  events: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(GA4_LIMITS.nameLength),
        params: z.record(z.string(), z.unknown()).optional(),
        at: z.number().int().positive().optional(),
      }),
    )
    .min(1)
    .max(GA4_LIMITS.eventsPerRequest),
});
export type Ga4CollectBody = z.infer<typeof ga4CollectBody>;

/** The codes of a send that the route answers with 400: a refusal of the request, not a fault of the server. */
const REFUSALS = new Set(['analytics.ga4.invalid', 'analytics.ga4.unknown', 'analytics.ga4.via', 'analytics.ga4.surface', 'analytics.ga4.too_old', 'analytics.ga4.client_id']);

function refused(field: string, message: string, cause?: unknown): HttpError {
  return new HttpError(400, 'analytics.ga4.invalid', message, { ...(cause === undefined ? {} : { cause }), fields: { field } });
}

async function readBody(ctx: RequestContext): Promise<Ga4CollectBody> {
  let json: unknown;
  try {
    json = JSON.parse(await ctx.req.text());
  } catch (cause) {
    if (cause instanceof SyntaxError) throw refused('body', 'The collect body is not valid JSON', cause);
    throw cause;
  }
  const parsed = ga4CollectBody.safeParse(json);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.map(String).join('.') ?? '';
  throw refused(field, `Field "${field}" ${parsed.error.issues[0]?.message ?? 'is not valid'}`, parsed.error);
}

/** The params of event `index` with a redacted `page_location`. An address that is no URL answers 400 with its field. */
function redacted(params: Record<string, unknown> | undefined, index: number): Record<string, unknown> {
  const p = { ...params };
  if (typeof p.page_location !== 'string') return p;
  try {
    p.page_location = redactAddress(p.page_location);
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    throw refused(`events.${index}.params.page_location`, 'Field "page_location" is not a URL', cause);
  }
  return p;
}

/** The `user_id` of the send: the id of the actor of a signed-in request, which the body must not contradict. */
function userIdOf(ctx: RequestContext, body: Ga4CollectBody): string | undefined {
  const actor = ctx.actor?.id;
  if (actor === undefined || body.user_id === undefined) return body.user_id;
  if (body.user_id !== actor) throw refused('user_id', 'Field "user_id" is not the id of the signed-in user');
  return actor;
}

/** Runs the check, then the send. A refusal of either answers 400 with its field. */
async function checkedSend(ctx: RequestContext, events: Ga4SendEvent[], context: Ga4SendContext, session: () => Promise<StreamSession | undefined>): Promise<void> {
  const ga4 = ctx.get(GA4);
  try {
    ga4.check(events, context);
    const s = await session();
    await ga4.send(events, { ...context, ...(s === undefined ? {} : { session: s }) });
  } catch (err) {
    if (err instanceof LaunchwrightError && REFUSALS.has(err.code)) throw new HttpError(400, err.code, err.message, { cause: err, fields: { field: String(err.context.field ?? '') } });
    throw err;
  }
}

/**
 * `POST <analytics.ga4.server.collectPath>`: up to 25 events of one page. It takes the client id
 * of `_ga`, else of `lw_cid`, else a new one, and sends through `GA4`. It answers 204, also when
 * consent skips the send, and 400 with the field. Every check runs before a cache write.
 *
 * `lw_cid` holds the client id and its signature, with a key from the API secret of a sending tag.
 * Only a client id that a signed `lw_cid` holds opens or joins the cache session. A new id sends
 * its first session with no cache write, and a known id without a valid signature sends no
 * session. Both get a signed `lw_cid`. Without an analytics grant the route sets no cookie.
 */
export async function collectGa4({ ctx }: HandlerArgs): Promise<Response> {
  const body = await readBody(ctx);
  const clock = ctx.get(CLOCK);
  const nowMs = clock.now();
  const events: Ga4SendEvent[] = body.events.map((e, i) => ({ name: e.name, params: redacted(e.params, i), ...(e.at === undefined ? {} : { at: new Date(e.at) }) }));
  const userId = userIdOf(ctx, body);
  const analytics = ctx.get(CONFIG).section<AnalyticsConfig>('analytics');
  const fallback = analytics.ga4.consentDefault;
  const consent = consentOf(ctx.req) ?? { analytics: fallback, ads: fallback };
  const cookieValue = requestCookie(ctx.req, CLIENT_ID_COOKIE);
  const known = gaClientId(requestCookie(ctx.req, '_ga')) ?? cookieClientId(cookieValue);
  const clientId = consent.analytics === 'granted' ? (known ?? mintClientId(nowMs)) : undefined;
  const key = clientIdKey(ctx.get(GA4).sendingTags().map((t) => t.apiSecret as string));
  const signed = verifiedClientId(cookieValue, key);
  const session = async (): Promise<StreamSession | undefined> => {
    if (clientId === undefined) return undefined;
    if (known === undefined) return firstSession(clientId, nowMs);
    if (signed !== clientId) return undefined;
    return new Ga4Sessions(ctx.get(CACHE).driver(analytics.cache), () => clock.now(), (ms) => clock.sleep(ms)).touch(clientId);
  };
  await checkedSend(
    ctx,
    events,
    {
      request: ctx.req,
      consent,
      origin: 'collect',
      ...(clientId === undefined ? {} : { clientId }),
      ...(body.surface === undefined ? {} : { surface: body.surface }),
      ...(userId === undefined ? {} : { userId }),
      ...(ctx.ip === undefined ? {} : { ip: ctx.ip }),
    },
    session,
  );
  const res = new Response(null, { status: 204 });
  if (clientId !== undefined && key !== undefined && signed !== clientId) {
    res.headers.append('set-cookie', `${CLIENT_ID_COOKIE}=${signClientId(clientId, key)}; Path=/; Max-Age=${CLIENT_ID_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax`);
  }
  return res;
}

/**
 * The route table of the collect route (id `ga4.collect`). Each client gets
 * `analytics.ga4.server.ratePerMinute` requests a minute: in the store of the `ratelimit` module
 * when the app has it, else in a window of this process. The CSRF check is the origin check, so
 * the page posts `application/json`: a JSON Blob with `sendBeacon`, or `fetch` with `keepalive`.
 */
export function ga4CollectRoutes(cfg: Pick<Ga4Config, 'server'>): ModuleRouteTable {
  return moduleRoutes('analytics', (r) => {
    r.group({ name: 'analytics', locales: 'none', csrf: 'origin', bodyLimit: '32kb' }, (g) => {
      g.post(cfg.server.collectPath, collectGa4, { id: GA4_COLLECT_ROUTE, rateLimit: `${cfg.server.ratePerMinute}/min` });
    });
  });
}
