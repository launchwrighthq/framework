// The push prompt routes of the web push channel: the client reports the prompt and the browser's
// answer per device. A session reports as its user, a visitor through the `auth` visitor cookie.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, systemClock, z } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import { PROMPT_OUTCOMES, recordPushPrompt } from '../services/push-prompts.mts';
import { NOTIFY_ACCOUNTS } from '../tokens.mts';

const body = z.object({ outcome: z.enum(PROMPT_OUTCOMES), deviceId: z.uuid().optional() }).strict();

/** The device of the report: the session device, else the body, else the `x-lw-device-id` header. */
function deviceOf(ctx: RequestContext, given: string | undefined): string {
  const session = typeof ctx.actor?.deviceId === 'string' ? ctx.actor.deviceId : undefined;
  const header = ctx.req.headers.get('x-lw-device-id');
  const device = session ?? given ?? (header !== null && z.uuid().safeParse(header).success ? header : undefined);
  if (device === undefined) throw new HttpError(400, 'notify.prompt.device', 'Name the device: the session device, deviceId or the x-lw-device-id header');
  return device;
}

async function report(ctx: RequestContext, input: unknown, owner: { userId: string | null; visitorId: string | null }): Promise<Response> {
  const parsed = body.safeParse(input ?? {});
  if (!parsed.success) throw new HttpError(400, 'notify.input.invalid', `The request is not valid: ${parsed.error.issues[0]?.message ?? 'bad input'}`, { cause: parsed.error });
  const clock = ctx.container.has(CLOCK) ? ctx.get(CLOCK) : systemClock;
  const tenantId = requestTenant(ctx) ?? DEFAULT_TENANT_ID;
  await recordPushPrompt(ctx.get(DB), { tenantId, deviceId: deviceOf(ctx, parsed.data.deviceId), ...owner, outcome: parsed.data.outcome, at: clock.date() });
  return new Response(null, { status: 204 });
}

/** `POST /v1/notifications/push-prompt` `{ outcome, deviceId? }`: the prompt outcome of a device of the session user. */
export async function reportPushPrompt({ ctx, input }: HandlerArgs): Promise<Response> {
  const userId = ctx.actor?.userId;
  if (typeof userId !== 'string') throw new HttpError(401, 'notify.unauthenticated', 'Sign in first');
  return report(ctx, input, { userId, visitorId: null });
}

/** `POST /v1/notifications/push-prompt/visitor` `{ outcome, deviceId? }`: the prompt outcome of a visitor's device. Without a visitor, 401. */
export async function reportVisitorPushPrompt({ ctx, input }: HandlerArgs): Promise<Response> {
  const visitorId = ctx.container.has(NOTIFY_ACCOUNTS) ? await ctx.get(NOTIFY_ACCOUNTS).visitorOf(ctx) : undefined;
  if (visitorId === undefined) throw new HttpError(401, 'notify.visitor.unknown', 'No visitor: open the app first');
  return report(ctx, input, { userId: null, visitorId });
}
