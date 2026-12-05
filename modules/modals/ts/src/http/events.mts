// `POST /v1/modals/events`. A signed-in user and a visitor both record;
// a caller with neither gets 200 and no row.
import { attachSession, requestTenant, VISITORS } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError, RATE_POLICIES, type RequestContext } from '@launchwrighthq/http';
import { CONFIG, z } from '@launchwrighthq/kernel';
import type { ModalsConfig } from '../config.mts';
import { MODAL_ID, MODAL_OUTCOMES, MODAL_SURFACES, type ModalEventRequest } from '../core/services/wire.mts';
import type { ModalSubject } from '../services/events.mts';
import { MODAL_EVENTS } from '../tokens.mts';

const text = (max: number) => z.string().min(1).max(max);

/** The body of the route. */
export const modalEventSchema = z.object({
  event: z.enum(['shown', 'closed']),
  showId: z.uuid(),
  modal: z.string().regex(MODAL_ID),
  surface: z.enum(MODAL_SURFACES),
  abtest: text(100).optional(),
  variant: text(100).optional(),
  proof: text(512).optional(),
  subjectRef: text(200).optional(),
  outcome: z.enum(MODAL_OUTCOMES).optional(),
  face: text(100).optional(),
});

interface Caller {
  tenantId: string | undefined;
  subject: ModalSubject | undefined;
  /** The rate limit subject: the user, the visitor, else the client address. */
  key: string | undefined;
}

/** The user of a live session, else the visitor of the cookie that `auth` knows, else nobody. */
async function callerOf(ctx: RequestContext): Promise<Caller> {
  const actor = await attachSession(ctx);
  if (actor !== undefined) return { tenantId: actor.tenantId, subject: { userId: actor.userId }, key: `user:${actor.userId}` };
  const tenantId = requestTenant(ctx);
  const byIp = ctx.ip === undefined ? undefined : `ip:${ctx.ip}`;
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.cookieOf(ctx.req);
  if (tenantId === undefined || cookie === undefined) return { tenantId, subject: undefined, key: byIp };
  const visitor = await visitors.find(tenantId, cookie);
  if (visitor === undefined) return { tenantId, subject: undefined, key: byIp };
  return { tenantId, subject: { visitorId: visitor.id }, key: `visitor:${visitor.id}` };
}

/** Takes one record from the policy of `modals.events.policy`. Over the limit: 429 `modals.rate.limited`. */
async function limit(ctx: RequestContext, policy: string, key: string): Promise<void> {
  const take = await ctx.get(RATE_POLICIES).take(policy, { subject: key });
  if (take.ok) return;
  throw new HttpError(429, 'modals.rate.limited', 'Too many modal events. Try again later', { headers: { 'retry-after': String(Math.max(1, Math.ceil(take.retryAfterMs / 1000))) } });
}

/**
 * `POST /v1/modals/events`: a `shown` event opens the row of a show, a `closed` event fills it.
 * Gives `{ recorded }`: false for a caller with no session and no visitor, a resent event, or a
 * show id of another subject. A bad body gives 400 `modals.event.invalid`; an id outside
 * `modals.ids` gives 400 `modals.event.modal`.
 */
export async function recordEvent({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const parsed = modalEventSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join('.') ?? '';
    throw new HttpError(400, 'modals.event.invalid', `Field "${field}" ${issue?.message ?? 'is not valid'}`, { cause: parsed.error });
  }
  const body = parsed.data as ModalEventRequest;
  const cfg = ctx.get(CONFIG).section<ModalsConfig>('modals');
  if (cfg.ids.length > 0 && !cfg.ids.includes(body.modal)) throw new HttpError(400, 'modals.event.modal', `Modal "${body.modal}" is not in modals.ids`);
  const caller = await callerOf(ctx);
  if (caller.key !== undefined) await limit(ctx, cfg.events.policy, caller.key);
  if (caller.tenantId === undefined || caller.subject === undefined) return { recorded: false };
  const events = ctx.get(MODAL_EVENTS);
  const recorded = body.event === 'shown' ? await events.recordShown(caller.tenantId, caller.subject, body) : await events.recordClosed(caller.tenantId, caller.subject, body);
  return { recorded };
}
