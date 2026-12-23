// The end-user routes of `notify` under `/v1/notifications`: the inbox and its SSE
// stream, preferences, quiet hours, push subscriptions, devices, mutes and the open beacon.
// Each route but the beacon and the visitor subscription needs a session: the user changes only
// their own rows, with no permission leaf.
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import { pushSubscription } from '../drivers/channel/webpush.mts';
import type { InboxCursor, InboxItem } from '../services/inbox.mts';

/** The first cursor of a stream: no id sorts before it. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
import type { Mute } from '../services/mutes.mts';
import type { NotifyService } from '../services/notify.mts';
import { PREFERENCE_ALL } from '../services/preferences.mts';
import { INSTALL_SECRET, type Subscription, subscriptionKey, type SubscriptionOwner } from '../services/subscriptions.mts';
import { type AccountDevice, NOTIFY, NOTIFY_ACCOUNTS } from '../tokens.mts';

const MODES = ['off', 'instant', 'hourly', 'daily', 'default'] as const;

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input ?? {});
  if (!parsed.success) throw new HttpError(400, 'notify.input.invalid', `The request is not valid: ${parsed.error.issues[0]?.message ?? 'bad input'}`, { cause: parsed.error });
  return parsed.data;
}

/** The user and tenant of a session. */
interface SessionUser {
  userId: string;
  tenantId: string;
}

/** The session actor of the request. The `auth: 'session'` guard sets it. */
function actorOf(ctx: RequestContext): SessionUser {
  const userId = ctx.actor?.userId;
  const tenantId = ctx.actor?.tenantId;
  if (typeof userId !== 'string' || typeof tenantId !== 'string') throw new HttpError(401, 'notify.unauthenticated', 'Sign in first');
  return { userId, tenantId };
}

function service(ctx: RequestContext): NotifyService {
  return ctx.get(NOTIFY);
}

function clockOf(ctx: RequestContext): Clock {
  return ctx.container.has(CLOCK) ? ctx.get(CLOCK) : systemClock;
}

/** Turns a refusal of the service (`notify.type.unknown`, `notify.preference.*`, `notify.quiet.invalid`, ...) into a 400. A config fault (`notify.subscription.index`) stays a 500. */
async function refused<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LaunchwrightError && !(err instanceof HttpError) && err.code.startsWith('notify.') && err.code !== 'notify.subscription.index') {
      throw new HttpError(err.code === 'notify.subscription.taken' ? 409 : 400, err.code, err.message, { cause: err });
    }
    throw err;
  }
}

/** The wire form of an inbox item. */
export function inboxItemView(r: InboxItem): Record<string, unknown> {
  return { id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, data: r.data, readAt: r.readAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() };
}

function muteView(m: Mute): Record<string, unknown> {
  return { id: m.id, type: m.type, subject: m.subject === '' ? null : m.subject, until: m.until?.toISOString() ?? null, createdAt: m.createdAt.toISOString() };
}

/** The name of an `auth` device: its own name, else `<browser> on <os>`, else null. */
function deviceLabel(d: AccountDevice | undefined): string | null {
  if (d === undefined) return null;
  if (d.name !== null) return d.name;
  if (d.browser !== null && d.os !== null) return `${d.browser} on ${d.os}`;
  return d.browser ?? d.os;
}

/** `label` is the name of the row's `auth` device. `current` is true for the address of the calling browser. */
function subscriptionView(s: Subscription, devices: AccountDevice[], current: string | undefined): Record<string, unknown> {
  return {
    id: s.id,
    channel: s.channel,
    deviceId: s.deviceId,
    label: deviceLabel(devices.find((d) => d.id === s.deviceId)),
    current: current !== undefined && subscriptionKey(s.channel, s.address) === current,
    createdAt: s.createdAt.toISOString(),
    lastSentAt: s.lastSentAt?.toISOString() ?? null,
  };
}

/** The `auth` devices of a signed-in user, or none without `NOTIFY_ACCOUNTS`. */
async function devicesOf(ctx: RequestContext, owner: SubscriptionOwner, tenantId: string | null): Promise<AccountDevice[]> {
  if (!('userId' in owner) || tenantId === null || !ctx.container.has(NOTIFY_ACCOUNTS)) return [];
  return ctx.get(NOTIFY_ACCOUNTS).devices(tenantId, owner.userId);
}

/** `GET /v1/notifications/inbox?unread=&before=&limit=`: the newest items first, and the unread count. */
export async function listInbox({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const q = parse(
    z.object({ unread: z.enum(['1', 'true', '0', 'false']).optional(), before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(200).optional() }),
    input,
  );
  const inbox = service(ctx).inbox;
  const items = await inbox.list(actor.userId, {
    ...(q.unread === '1' || q.unread === 'true' ? { unread: true } : {}),
    ...(q.before !== undefined ? { before: new Date(q.before) } : {}),
    ...(q.limit !== undefined ? { limit: q.limit } : {}),
  });
  return { items: items.map(inboxItemView), unread: await inbox.unreadCount(actor.userId) };
}

/** `GET /v1/notifications/inbox/unread-count`. */
export async function unreadCount({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  return { unread: await service(ctx).inbox.unreadCount(actorOf(ctx).userId) };
}

/** `POST /v1/notifications/inbox/read` `{ ids? }`: marks the listed items read, or every unread item. Each read item counts as opened. */
export async function readInbox({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(500).optional() }), input);
  const notify = service(ctx);
  const unreadIds = ids ?? (await notify.inbox.list(actor.userId, { unread: true, limit: 200 })).map((i) => i.id);
  const read = await notify.inbox.markRead(actor.userId, ids, clockOf(ctx).date());
  await notify.openedInbox(actor.userId, unreadIds, clockOf(ctx).date());
  return { read, unread: await notify.inbox.unreadCount(actor.userId) };
}

/** `DELETE /v1/notifications/inbox/:id`. */
export async function deleteInboxItem({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const id = ctx.params.id ?? '';
  if (!z.uuid().safeParse(id).success || !(await service(ctx).inbox.remove(actor.userId, id))) {
    throw new HttpError(404, 'notify.inbox.not-found', 'No such inbox item');
  }
  return new Response(null, { status: 204 });
}

/**
 * `GET /v1/notifications/inbox/stream`: server-sent events. It sends `unread` (`{ unread }`) at
 * once and after each poll that finds new items, and `item` (an inbox item) for each new item.
 * Each poll, every `stream.pollMs`, reads only the items after the last one sent. A read on
 * another tab shows at the next new item or the next stream. It ends after `stream.maxMs`; the
 * client opens it again.
 */
export function streamInbox({ ctx }: HandlerArgs): Response {
  const actor = actorOf(ctx);
  const notify = service(ctx);
  const clock = clockOf(ctx);
  const { pollMs, maxMs } = notify.settings.stream;
  const stop = new AbortController();
  const abort = () => stop.abort();
  ctx.req.signal.addEventListener('abort', abort, { once: true });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const started = clock.now();
      let cursor: InboxCursor = { createdAt: clock.date(), id: NIL_UUID };
      try {
        send('unread', { unread: await notify.inbox.unreadCount(actor.userId) });
        while (!stop.signal.aborted) {
          const fresh = await notify.inbox.after(actor.userId, cursor);
          for (const item of fresh) send('item', inboxItemView(item));
          const newest = fresh.at(-1);
          if (newest !== undefined) {
            cursor = { createdAt: newest.createdAt, id: newest.id };
            send('unread', { unread: await notify.inbox.unreadCount(actor.userId) });
          }
          if (clock.now() - started >= maxMs) break;
          await clock.sleep(pollMs, stop.signal);
        }
      } catch (err) {
        // The client left: the sleep rejects with the abort reason. Any other error ends the stream with it.
        if (!stop.signal.aborted) {
          controller.error(err);
          return;
        }
      } finally {
        ctx.req.signal.removeEventListener('abort', abort);
      }
      controller.close();
    },
    cancel() {
      stop.abort();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}

/** `GET /v1/notifications/preferences`: the matrix of every type and channel in the tenant of the session, and the switches of the user. */
export async function getPreferences({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { preferences } = service(ctx);
  return { cells: await preferences.matrix(actor.userId, actor.tenantId), switches: await preferences.switches(actor.userId, actor.tenantId) };
}

/**
 * `PUT /v1/notifications/preferences` `{ type, channel, mode }`. `mode: 'default'` deletes the row.
 * Gives the cell. With type or channel `*` it sets a switch and gives `{ type, channel, mode }`, with
 * mode null after a delete.
 */
export async function putPreference({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const p = parse(z.object({ type: z.string().min(1).max(200), channel: z.string().min(1).max(100), mode: z.enum(MODES) }), input);
  const notify = service(ctx);
  await refused(async () => {
    if (p.mode === 'default') {
      if (p.type !== PREFERENCE_ALL) notify.catalog.get(p.type);
      await notify.preferences.reset(actor.userId, actor.tenantId, p.type, p.channel);
    } else {
      await notify.preferences.set(actor.userId, actor.tenantId, p.type, p.channel, p.mode);
    }
  });
  if (p.type === PREFERENCE_ALL || p.channel === PREFERENCE_ALL) return { type: p.type, channel: p.channel, mode: p.mode === 'default' ? null : p.mode };
  const cell = (await notify.preferences.matrix(actor.userId, actor.tenantId)).find((c) => c.type === p.type && c.channel === p.channel);
  if (cell === undefined) throw new HttpError(400, 'notify.preference.channel', `Notification "${p.type}" has no channel "${p.channel}"`);
  return cell as unknown as Record<string, unknown>;
}

/** `GET /v1/notifications/quiet`: `{ quiet }`, null when the user has no quiet hours. */
export async function getQuiet({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  return { quiet: await service(ctx).quiet.get(actorOf(ctx).userId) };
}

/** `PUT /v1/notifications/quiet` `{ timezone, start, end }` (`HH:MM`). */
export async function putQuiet({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const w = parse(z.object({ timezone: z.string().min(1).max(64), start: z.string().max(5), end: z.string().max(5) }), input);
  await refused(() => service(ctx).quiet.set(actor.userId, w));
  return { quiet: await service(ctx).quiet.get(actor.userId) };
}

/** `DELETE /v1/notifications/quiet`. */
export async function deleteQuiet({ ctx }: HandlerArgs): Promise<Response> {
  await service(ctx).quiet.clear(actorOf(ctx).userId);
  return new Response(null, { status: 204 });
}

/**
 * The body of a push subscription: the browser `PushSubscription.toJSON()` that `client`
 * `subscribePush` posts (webpush), or `{ channel: 'expo', token }`. `installSecret` is the secret of
 * the app install, which lets the token move to the next user of that install. `deviceId` names the `auth`
 * device; the `x-lw-device-id` header gives it too.
 */
const subscribeBody = z.union([
  pushSubscription.extend({ expirationTime: z.number().nullable().optional(), deviceId: z.uuid().optional() }),
  z.object({ channel: z.string().min(1).max(50), token: z.string().min(1).max(512), deviceId: z.uuid().optional(), installSecret: z.string().min(INSTALL_SECRET.min).max(INSTALL_SECRET.max).optional() }),
]);

async function subscribeAs(ctx: RequestContext, owner: SubscriptionOwner, input: unknown, tenantId: string | null): Promise<Response> {
  const body = parse(subscribeBody, input);
  const notify = service(ctx);
  const header = ctx.req.headers.get('x-lw-device-id');
  // The device of the session comes from the server; it alone proves the browser for a takeover.
  const sessionDevice = typeof ctx.actor?.deviceId === 'string' ? ctx.actor.deviceId : undefined;
  const deviceId = sessionDevice ?? body.deviceId ?? (header !== null && z.uuid().safeParse(header).success ? header : null);
  const userAgent = ctx.req.headers.get('user-agent')?.slice(0, 256);
  // A signed-in user takes over the row of the visitor that the same browser was before sign-in.
  const visitor = 'userId' in owner && ctx.container.has(NOTIFY_ACCOUNTS) ? await ctx.get(NOTIFY_ACCOUNTS).visitorOf(ctx) : undefined;
  const opts = {
    tenantId,
    deviceId,
    ...(userAgent !== undefined ? { userAgent } : {}),
    ...(visitor !== undefined ? { adoptVisitorId: visitor } : {}),
    ...(sessionDevice !== undefined && 'userId' in owner ? { provenDeviceId: sessionDevice } : {}),
  };
  const sub =
    'endpoint' in body
      ? await refused(() => notify.subscriptions.subscribeAs(owner, 'webpush', { endpoint: body.endpoint, keys: body.keys }, opts))
      : await refused(async () => {
          if (!notify.channels.knows(body.channel) || !notify.channels.driver(body.channel).supports('subscriptions')) {
            throw new HttpError(400, 'notify.subscription.channel', `Channel "${body.channel}" takes no device subscription`);
          }
          return notify.subscriptions.subscribeAs(owner, body.channel, body.token, { ...opts, ...(body.installSecret !== undefined ? { installSecret: body.installSecret } : {}) });
        });
  return Response.json(subscriptionView(sub, await devicesOf(ctx, owner, tenantId), subscriptionKey(sub.channel, sub.address)), { status: 201 });
}

/**
 * `POST /v1/notifications/push-subscriptions`: stores the push subscription of the user's
 * device. A row of another owner moves to the user only with the same push keys, the same install
 * secret or the same session device; else 409 `notify.subscription.taken` and nothing changes.
 */
export async function addPushSubscription({ ctx, input }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  return subscribeAs(ctx, { userId: actor.userId }, input, actor.tenantId);
}

/**
 * `POST /v1/notifications/push-subscriptions/visitor`: the push subscription of a visitor before
 * sign-in. The visitor comes from the `auth` visitor cookie; without one it gives 401. At sign-in
 * the fold hook moves the row to the user.
 */
export async function addVisitorPushSubscription({ ctx, input }: HandlerArgs): Promise<Response> {
  return subscribeAs(ctx, { visitorId: await visitorOf(ctx) }, input, requestTenant(ctx) ?? null);
}

/** The visitor of the `auth` visitor cookie. Throws 401 without one. */
async function visitorOf(ctx: RequestContext): Promise<string> {
  const visitorId = ctx.container.has(NOTIFY_ACCOUNTS) ? await ctx.get(NOTIFY_ACCOUNTS).visitorOf(ctx) : undefined;
  if (visitorId === undefined) throw new HttpError(401, 'notify.visitor.unknown', 'No visitor: open the app first');
  return visitorId;
}

/** Deletes the subscription of `owner` that the body names: `{ endpoint }` or `{ channel, token }`. */
async function unsubscribeAs(ctx: RequestContext, owner: SubscriptionOwner, input: unknown): Promise<Response> {
  const body = parse(z.union([z.object({ endpoint: z.url() }), z.object({ channel: z.string().min(1).max(50), token: z.string().min(1).max(512) })]), input);
  const [channel, address] = 'endpoint' in body ? ['webpush', body.endpoint] : [body.channel, body.token];
  if (!(await service(ctx).subscriptions.unsubscribeOwned(owner, channel, address))) {
    throw new HttpError(404, 'notify.subscription.not-found', 'No such push subscription of the caller');
  }
  return new Response(null, { status: 204 });
}

/**
 * `DELETE /v1/notifications/push-subscriptions/visitor` `{ endpoint }` or `{ channel, token }`: removes
 * a device of a visitor before sign-in. Without the visitor cookie it gives 401. A row that moved to
 * a user stays.
 */
export async function removeVisitorPushSubscription({ ctx, input }: HandlerArgs): Promise<Response> {
  return unsubscribeAs(ctx, { visitorId: await visitorOf(ctx) }, input);
}

/** `DELETE /v1/notifications/push-subscriptions` `{ endpoint }` or `{ channel, token }`: removes a device of the user. */
export async function removePushSubscription({ ctx, input }: HandlerArgs): Promise<Response> {
  return unsubscribeAs(ctx, { userId: actorOf(ctx).userId }, input);
}

/** `DELETE /v1/notifications/push-subscriptions/:id`: removes one push subscription of the user by its id. */
export async function deletePushSubscription({ ctx }: HandlerArgs): Promise<Response> {
  const id = ctx.params.id ?? '';
  if (!z.uuid().safeParse(id).success || !(await service(ctx).subscriptions.unsubscribeById({ userId: actorOf(ctx).userId }, id))) {
    throw new HttpError(404, 'notify.subscription.not-found', 'No such push subscription of this user');
  }
  return new Response(null, { status: 204 });
}

/**
 * `GET /v1/notifications/devices?current=`: the user's devices of `auth`, each with its push
 * subscriptions, and the subscriptions of no known device. `current` is the push endpoint (or the
 * token) of the calling browser: its subscription has `current: true`.
 */
export async function listDevices({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { current } = parse(z.object({ current: z.string().min(1).max(2048).optional() }), input);
  const subs = await service(ctx).subscriptions.list(actor.userId);
  const devices = await devicesOf(ctx, { userId: actor.userId }, actor.tenantId);
  const view = (s: Subscription) => subscriptionView(s, devices, current);
  const known = new Set(devices.map((d) => d.id));
  return {
    devices: devices.map((d) => ({
      id: d.id,
      name: d.name,
      surface: d.surface,
      browser: d.browser,
      os: d.os,
      lastSeenAt: d.lastSeenAt.toISOString(),
      subscriptions: subs.filter((s) => s.deviceId === d.id).map(view),
    })),
    unassigned: subs.filter((s) => s.deviceId === null || !known.has(s.deviceId)).map(view),
  };
}

/** `GET /v1/notifications/mutes`: the live mutes of the user. */
export async function listMutes({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  return { mutes: (await service(ctx).mutes.list(actorOf(ctx).userId, clockOf(ctx).date())).map(muteView) };
}

/** `POST /v1/notifications/mutes` `{ type, subject?, until? }`: mutes a type, or one subject of it. */
export async function addMute({ ctx, input }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const p = parse(z.object({ type: z.string().min(1).max(200), subject: z.string().min(1).max(200).optional(), until: z.iso.datetime().nullable().optional() }), input);
  const mute = await refused(() =>
    service(ctx).mutes.add(actor.userId, p.type, { ...(p.subject !== undefined ? { subject: p.subject } : {}), until: p.until ? new Date(p.until) : null }),
  );
  return Response.json(muteView(mute), { status: 201 });
}

/** `DELETE /v1/notifications/mutes/:id`. */
export async function deleteMute({ ctx }: HandlerArgs): Promise<Response> {
  const id = ctx.params.id ?? '';
  if (!z.uuid().safeParse(id).success || !(await service(ctx).mutes.remove(actorOf(ctx).userId, id))) {
    throw new HttpError(404, 'notify.mute.not-found', 'No such mute');
  }
  return new Response(null, { status: 204 });
}

/**
 * `POST /v1/notifications/opened` `{ mark }`: the open beacon. The client sends the `lw_n` value of
 * the link that opened the app. It needs no session: the mark is a random secret. It always gives
 * 204, so it does not tell which marks exist.
 */
export async function openedBeacon({ ctx, input }: HandlerArgs): Promise<Response> {
  const { mark } = parse(z.object({ mark: z.string().regex(/^n[0-9a-f]{24}$/) }), input);
  await service(ctx).opened(mark, clockOf(ctx).date());
  return new Response(null, { status: 204 });
}
