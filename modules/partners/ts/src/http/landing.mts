// The app routes of a landing page: the page JSON, the preview, the funnel steps, the goal prompt
// steps and the offer hold and claim. The page serves guests: the visitor cookie of `auth` keeps the
// variant, the steps and the hold of a visitor, and the route gives a new cookie to a first visit.
import { randomBytes } from 'node:crypto';
import { rbacActor } from '@launchwrighthq/api';
import { AUTH, attachSession, requestTenant, VISITORS } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { arrivalParams, clickIdOfQuery, clickIdOfValue, REFERRAL_CAPTURE } from '@launchwrighthq/referrals';
import { DB } from '@launchwrighthq/db';
import { LANDING_EVENT_KINDS } from '../schema.mts';
import { attributionOf } from '../services/facts.mts';
import type { PageRequest } from '../services/landing-page.mts';
import { holdView } from '../services/landing-page-offer.mts';
import { LANDING_FILE_URL, LANDING_HOLDS, LANDING_PAGES } from '../services/landings-provider.mts';
import { PARTNER_OFFERS } from '../services/registries-tokens.mts';
import { shareOptionsOf } from '../services/share-options.mts';

const SLUG = z.string().regex(/^[a-z0-9]{8}$/);
/** The click id of the address of the page. A value that is no click id, such as a placeholder that no network filled in, counts as none. */
const CLICK = z.string().transform(clickIdOfValue);
const LOCALE = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);
const PAGE_STEPS = LANDING_EVENT_KINDS.filter((k) => k !== 'goal_prompt_shown' && k !== 'goal_prompt_opened' && k !== 'offer_claimed');

/** `query` is the query of the address of the page, as one encoded value. */
const pageInput = z.object({ slug: SLUG, click: CLICK.optional(), query: z.string().max(8000).default(''), lang: LOCALE.optional() });
const previewInput = z.object({ t: z.string().min(1).max(300), lang: LOCALE.optional() });
const stepInput = z.object({ slug: SLUG, kind: z.enum(PAGE_STEPS as [string, ...string[]]), landingId: z.uuid(), variant: z.string().regex(/^[a-z]$/), click: CLICK.optional(), language: LOCALE.optional() });
const promptInput = z.object({ kind: z.enum(['goal_prompt_shown', 'goal_prompt_opened']) });
const holdInput = z.object({ slug: SLUG });
const claimInput = z.object({ hold: z.uuid() });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue?.path.map(String).join('.') ?? '';
  throw new HttpError(400, 'partners.input.invalid', field === '' ? 'The input is not valid' : `Field "${field}" ${issue?.message ?? 'is not valid'}`, { cause: r.error });
}

function tenantOf(ctx: RequestContext): string {
  const tenantId = requestTenant(ctx);
  if (tenantId === undefined) throw new HttpError(400, 'partners.tenant.missing', 'The request names no tenant');
  return tenantId;
}

/** The locales that the visitor wants, in order: the query, then `Accept-Language`, then the request locale. */
function localesOf(ctx: RequestContext, lang: string | undefined): string[] {
  const header = (ctx.req.headers.get('accept-language') ?? '')
    .split(',')
    .map((part) => part.split(';')[0]?.trim() ?? '')
    .filter((tag) => LOCALE.safeParse(tag).success);
  return [...(lang === undefined ? [] : [lang]), ...header, ctx.locale];
}

/** The visitor id of the cookie, written on the first visit, and the cookie to set. */
async function visitorOf(ctx: RequestContext, tenantId: string): Promise<{ id: string; setCookie?: string }> {
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const row = await visitors.touch(tenantId, cookie.value);
  return { id: row.id, ...(cookie.setCookie === undefined ? {} : { setCookie: cookie.setCookie }) };
}

/** The visitor id of the cookie without a write, or undefined. */
async function knownVisitor(ctx: RequestContext, tenantId: string): Promise<string | undefined> {
  const visitors = ctx.get(VISITORS);
  const value = visitors.cookieOf(ctx.req);
  return value === undefined ? undefined : (await visitors.find(tenantId, value))?.id;
}

const fileUrlOf = (ctx: RequestContext): ((key: string) => string) => (ctx.container.has(LANDING_FILE_URL) ? ctx.get(LANDING_FILE_URL) : (key) => key);

function answer(body: unknown, ...setCookies: Array<string | undefined>): Response {
  const res = Response.json(body, { headers: { 'cache-control': 'no-store' } });
  for (const cookie of setCookies) if (cookie !== undefined) res.headers.append('set-cookie', cookie);
  return res;
}

/** The cookie and the header of the double-submit check of `http`. */
export const CSRF_COOKIE = '__Host-lw_csrf';

/**
 * The CSRF cookie of a visitor without one, with the attributes that the check of `http` sets. A
 * page that the app does not serve, such as a landing on a link domain, reads the page JSON first,
 * so this answer gives it the value that its event and hold writes repeat in `x-csrf-token`.
 */
function csrfCookie(ctx: RequestContext): string | undefined {
  const sent = (ctx.req.headers.get('cookie') ?? '').split(';').some((part) => part.trim().startsWith(`${CSRF_COOKIE}=`) && part.trim().length > CSRF_COOKIE.length + 1);
  return sent ? undefined : `${CSRF_COOKIE}=${randomBytes(32).toString('base64url')}; Path=/; Secure; SameSite=Lax`;
}

/**
 * `GET /v1/landing/:slug?query&click&lang`: the page JSON of the variant of the visitor. Its buttons
 * carry the click id and the parameters that the link keeps of `query`. `click` alone gives a click id. The visitor
 * holds the referral of the page with its landing and variant, so a sign-up after it claims through
 * that variant. A visitor who holds a referral keeps it.
 */
export async function getLandingPage({ ctx, input }: HandlerArgs): Promise<Response> {
  const q = parse(pageInput, input);
  const tenantId = tenantOf(ctx);
  const visitor = await visitorOf(ctx, tenantId);
  const query = new URLSearchParams(q.query);
  const arrived = { clickId: clickIdOfQuery(query) ?? q.click, params: arrivalParams(query) };
  const req: PageRequest = { tenantId, visitor: visitor.id, locales: localesOf(ctx, q.lang), arrived, share: shareOptionsOf(ctx.container), fileUrl: fileUrlOf(ctx) };
  const page = await ctx.get(LANDING_PAGES).view(q.slug, req);
  if (page.capture !== null) await ctx.get(REFERRAL_CAPTURE).capture(tenantId, visitor.id, { ...page.capture });
  return answer(page, visitor.setCookie, csrfCookie(ctx));
}

/** `GET /v1/landing/preview?t&lang`: the page of the generation and variant of a preview token. */
export async function getLandingPreview({ ctx, input }: HandlerArgs): Promise<Response> {
  const q = parse(previewInput, input);
  const tenantId = tenantOf(ctx);
  const page = await ctx.get(LANDING_PAGES).preview(q.t, ctx.get(AUTH).config.secret, { tenantId, locales: localesOf(ctx, q.lang), share: shareOptionsOf(ctx.container), fileUrl: fileUrlOf(ctx) });
  return answer(page);
}

/** `POST /v1/landing/:slug/event`: one step of the visitor. A replayed step answers `recorded: false`. */
export async function postLandingEvent({ ctx, input }: HandlerArgs): Promise<Response> {
  const b = parse(stepInput, input);
  const tenantId = tenantOf(ctx);
  const visitor = await knownVisitor(ctx, tenantId);
  if (visitor === undefined) return answer({ recorded: false });
  const step = { tenantId, visitor, kind: b.kind as (typeof PAGE_STEPS)[number], landingId: b.landingId, variant: b.variant, click: b.click ?? null, language: b.language ?? null };
  return answer({ recorded: await ctx.get(LANDING_PAGES).step(b.slug, step) });
}

/** `POST /v1/landing/goal-prompt`: a goal prompt step of the session user whose claim came through a landing. */
export async function postGoalPromptStep({ ctx, input }: HandlerArgs): Promise<Response> {
  const b = parse(promptInput, input);
  const actor = rbacActor(ctx);
  return answer({ recorded: await ctx.get(LANDING_PAGES).goalPromptStep(actor.tenantId, actor.userId, b.kind) });
}

/** `POST /v1/landing/:slug/offer/hold`: holds the offer of the page for the visitor and gives it with its deadline. */
export async function postOfferHold({ ctx, input }: HandlerArgs): Promise<Response> {
  const b = parse(holdInput, input);
  const tenantId = tenantOf(ctx);
  const visitor = await visitorOf(ctx, tenantId);
  return answer({ offer: await ctx.get(LANDING_PAGES).holdOffer(b.slug, tenantId, visitor.id) }, visitor.setCookie);
}

/**
 * `POST /v1/landing/offer/claim`: claims a hold of the visitor. With a session, the hold names the
 * user, and a user who joined through the link of the hold gets its offer now.
 */
export async function postOfferClaim({ ctx, input }: HandlerArgs): Promise<Response> {
  const b = parse(claimInput, input);
  const tenantId = tenantOf(ctx);
  const visitor = await knownVisitor(ctx, tenantId);
  if (visitor === undefined) throw new HttpError(404, 'partners.landing_offer.unknown', 'No such offer.');
  const session = await attachSession(ctx);
  const hold = await ctx.get(LANDING_HOLDS).claim(tenantId, b.hold, visitor, session?.userId ?? null);
  if (session != null) {
    const found = await attributionOf(ctx.get(DB), tenantId, session.userId);
    if (found?.linkId === hold.linkId) await ctx.get(PARTNER_OFFERS).take(tenantId, session.userId, found);
  }
  return answer({ hold: holdView(hold) });
}
