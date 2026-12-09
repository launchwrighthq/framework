// The collect route of GA4 server mode: the page posts its events with `sendBeacon`, and the
// server sends them through `GA4` with the client id cookie and the cache session.
import { randomInt } from 'node:crypto';
import { CACHE } from '@launchwrighthq/cache';
import { type HandlerArgs, HttpError, moduleRoutes, type ModuleRouteTable, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, CONFIG, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { redactAddress } from '../browser/index.mts';
import type { AnalyticsConfig } from '../config.mts';
import { type Ga4Config, GA4_SURFACES } from '../ga4/config.mts';
import { GA4_LIMITS } from '../ga4/services/catalogue.mts';
import { CLIENT_ID_COOKIE, consentOf, gaClientId, isClientId, requestCookie } from '../services/ga4-cookies.mts';
import { Ga4Sessions } from '../services/ga4-sessions.mts';
import { GA4 } from '../tokens.mts';

/** The id of the collect route, for `routes.analytics.disable` of a project. */
export const GA4_COLLECT_ROUTE = 'ga4.collect';

/** 2 years, in seconds: the life of cookie `lw_cid`. */
const CLIENT_ID_MAX_AGE_S = 2 * 365 * 24 * 60 * 60;

/** The body of the collect route. `at` is the event time in Unix milliseconds. */
export const ga4CollectBody = z.strictObject({
  surface: z.enum(GA4_SURFACES).optional(),
  /** The app user id that the page set with `setAnalyticsUser`. */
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

/** A new client id in the `_ga` form: 10 random digits, a dot, the Unix seconds. */
function mintClientId(nowMs: number): string {
  return `${randomInt(1_000_000_000, 10_000_000_000)}.${Math.floor(nowMs / 1000)}`;
}

function redacted(params: Record<string, unknown> | undefined): Record<string, unknown> {
  const p = { ...params };
  if (typeof p.page_location === 'string') p.page_location = redactAddress(p.page_location);
  return p;
}

/**
 * `POST <analytics.ga4.server.collectPath>`: up to 25 events of one page. It takes the client id
 * of `_ga`, else of `lw_cid`, else a new one in `lw_cid`, joins the cache session of that id, and
 * sends through `GA4`. It answers 204, also when consent skips the send, and 400 with the field.
 * Without an analytics grant it checks the events, and sets no cookie and no cache session.
 */
export async function collectGa4({ ctx }: HandlerArgs): Promise<Response> {
  const body = await readBody(ctx);
  const nowMs = ctx.get(CLOCK).now();
  const cookieId = requestCookie(ctx.req, CLIENT_ID_COOKIE);
  const known = gaClientId(requestCookie(ctx.req, '_ga')) ?? (isClientId(cookieId) ? cookieId : undefined);
  const analytics = ctx.get(CONFIG).section<AnalyticsConfig>('analytics');
  const fallback = analytics.ga4.consentDefault;
  const consent = consentOf(ctx.req) ?? { analytics: fallback, ads: fallback };
  const clientId = consent.analytics === 'granted' ? (known ?? mintClientId(nowMs)) : undefined;
  const session = clientId === undefined ? undefined : await new Ga4Sessions(ctx.get(CACHE).driver(analytics.cache), () => ctx.get(CLOCK).now()).touch(clientId);
  const events = body.events.map((e) => ({ name: e.name, params: redacted(e.params), ...(e.at === undefined ? {} : { at: new Date(e.at) }) }));
  try {
    await ctx.get(GA4).send(events, {
      request: ctx.req,
      consent,
      origin: 'collect',
      ...(clientId === undefined ? {} : { clientId }),
      ...(session === undefined ? {} : { session }),
      ...(body.surface === undefined ? {} : { surface: body.surface }),
      ...(body.user_id === undefined ? {} : { userId: body.user_id }),
      ...(ctx.ip === undefined ? {} : { ip: ctx.ip }),
    });
  } catch (err) {
    if (err instanceof LaunchwrightError && REFUSALS.has(err.code)) throw new HttpError(400, err.code, err.message, { cause: err, fields: { field: String(err.context.field ?? '') } });
    throw err;
  }
  const res = new Response(null, { status: 204 });
  if (clientId !== undefined && !isClientId(cookieId)) res.headers.append('set-cookie', `${CLIENT_ID_COOKIE}=${clientId}; Path=/; Max-Age=${CLIENT_ID_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax`);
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
