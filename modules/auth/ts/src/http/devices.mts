// The end-user routes of devices and sessions: the launch report,
// the device list with its sessions, rename, forget, the session list with place and time zone,
// end all sessions, and the user's time zone.
import { eq, type SQL } from 'drizzle-orm';
import { TENANT_SCOPE } from '@launchwrighthq/db';
import { CLIENT_HEADER, type HandlerArgs, parseClientHeader, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { sessions as sessionsTable } from '../schema/index.mts';
import { withCookies } from '../services/cookies.mts';
import type { DeviceRow } from '../services/devices.mts';
import { authError, parseInput } from '../services/errors.mts';
import { attachSession } from '../services/guard.mts';
import { validTimezone } from '../services/place.mts';
import { requestPlace } from '../services/request.mts';
import type { SessionActor, SessionInfo } from '../services/sessions.mts';
import { DEVICES, SESSIONS, USERS, VISITORS } from '../tokens.mts';
import { actorOf, endedSessionCookies } from './handlers.mts';

/** The wire form of a session for its own user. No token, no hash. */
export function sessionRow(s: SessionInfo, actor: SessionActor): Record<string, unknown> {
  return {
    id: s.id,
    kind: s.kind,
    method: s.method,
    deviceId: s.deviceId,
    surface: s.surface,
    place: s.place,
    lastPlace: s.lastPlace,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: s.id === actor.sessionId,
  };
}

/** The wire form of a device. */
export function deviceRow(d: DeviceRow): Record<string, unknown> {
  return {
    id: d.id,
    name: d.name,
    surface: d.surface,
    browser: d.browser,
    os: d.os,
    form: d.form,
    appVersion: d.appVersion,
    timezone: d.timezone,
    tzSource: d.tzSource,
    firstPlace: d.firstPlace,
    lastPlace: d.lastPlace,
    firstSeenAt: d.firstSeenAt.toISOString(),
    lastSeenAt: d.lastSeenAt.toISOString(),
  };
}

/**
 * `POST /auth/devices/seen` `{ deviceKey, surface, timezone?, locale?, appVersion?, tgPlatform? }`:
 * the launch report of a client, once per launch. With a session it updates the user's device;
 * without one, the device of the visitor (the cookie is set when it is new). Gives
 * `{ deviceId, isNew }`. A body with no `appVersion` takes the version of a valid `x-lw-client`
 * header. A malformed header is ignored.
 */
export async function reportDevice({ ctx, input }: HandlerArgs): Promise<Response> {
  const devices = ctx.get(DEVICES);
  const report = withClientVersion(parseInput(devices.report, input), ctx.req, devices.appVersionMax);
  const place = requestPlace(ctx);
  const actor = await attachSession(ctx);
  if (actor !== undefined) {
    const { device, isNew } = await devices.seen({ tenantId: actor.tenantId, userId: actor.userId }, report, place);
    return Response.json({ deviceId: device.id, isNew });
  }
  const visitors = ctx.get(VISITORS);
  const tenantId = tenantOf(ctx);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  const { device, isNew } = await devices.seen({ tenantId, visitorId: visitor.id }, report, place);
  return withCookies(Response.json({ deviceId: device.id, isNew }), cookie.setCookie === undefined ? [] : [cookie.setCookie]);
}

/** The report, with `appVersion` from `x-lw-client` when the body has none and the header is valid. */
function withClientVersion<R extends { appVersion?: string | undefined }>(report: R, req: Request, appVersionMax: number): R {
  if (report.appVersion !== undefined) return report;
  const client = parseClientHeader(req.headers.get(CLIENT_HEADER));
  if (client === undefined || client.version.length > appVersionMax) return report;
  return { ...report, appVersion: client.version };
}

function tenantOf(ctx: RequestContext): string {
  return ctx.get(TENANT_SCOPE).tenantId;
}

/** `GET /auth/devices`: the user's devices, last seen first, each with its live sessions. */
export async function listDevices({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const list = await ctx.get(DEVICES).list(actor.tenantId, actor.userId);
  const live = await ctx.get(SESSIONS).list(actor.tenantId, actor.userId);
  return {
    devices: list.map((d) => ({ ...deviceRow(d), current: d.id === actor.deviceId, sessions: live.filter((s) => s.deviceId === d.id).map((s) => sessionRow(s, actor)) })),
    // The sessions of no listed device, such as a sign-in from a client without a device key.
    unassigned: live.filter((s) => s.deviceId === null || !list.some((d) => d.id === s.deviceId)).map((s) => sessionRow(s, actor)),
    timezone: await ctx.get(DEVICES).timezoneOf(actor.tenantId, actor.userId),
  };
}

/** `POST /auth/devices/:id/rename` `{ name }`: sets the label of a device. An empty name clears it. */
export async function renameDevice({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { name } = parseInput(z.object({ name: z.string().max(60) }), input);
  return deviceRow(await ctx.get(DEVICES).rename(actor.tenantId, actor.userId, ctx.params.id ?? '', name));
}

/**
 * `POST /auth/devices/:id/forget`: ends the sessions of the device as `device-forgotten`, revokes
 * its trust and runs the `forgetDevice` hooks. Forgetting the current device clears the cookie.
 */
export async function forgetDevice({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const id = ctx.params.id ?? '';
  const sessions = ctx.get(SESSIONS);
  await ctx.get(DEVICES).forget(actor.tenantId, actor.userId, id, async (tx, deviceId) => {
    await sessions.endWhere(tx, eq(sessionsTable.deviceId, deviceId) as SQL, 'device-forgotten', { actorId: actor.userId });
  });
  const res = new Response(null, { status: 204 });
  return id === actor.deviceId ? withCookies(res, endedSessionCookies(ctx, actor)) : res;
}

/** `GET /auth/sessions`: the live sessions of the user with device, surface, place, last place and time zone. */
export async function listSessions({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const list = await ctx.get(SESSIONS).list(actor.tenantId, actor.userId);
  return { sessions: list.map((s) => sessionRow(s, actor)), timezone: await ctx.get(DEVICES).timezoneOf(actor.tenantId, actor.userId) };
}

/** `POST /auth/sessions/end-all`: ends every session of the user, this one too, and clears the cookie. Gives `{ ended }`. */
export async function endAllSessions({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const sessions = ctx.get(SESSIONS);
  const ended = await sessions.endAll(actor.tenantId, actor.userId, 'ended-all', actor);
  return withCookies(Response.json({ ended }), endedSessionCookies(ctx, actor));
}

/** `POST /auth/timezone` `{ timezone }`: sets the user's time zone, or clears it with null. */
export async function setTimezone({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { timezone } = parseInput(z.object({ timezone: z.string().max(64).nullable() }), input);
  if (timezone !== null && !validTimezone(timezone)) throw authError(400, 'auth.timezone.invalid', `"${timezone}" is not an IANA time zone`);
  await ctx.get(USERS).setTimezone(actor.tenantId, actor.userId, timezone);
  return { timezone: await ctx.get(DEVICES).timezoneOf(actor.tenantId, actor.userId) };
}
