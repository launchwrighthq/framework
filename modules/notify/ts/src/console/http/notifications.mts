// The console endpoints of `notify`: the catalog, the preferences and the inbox of a user, and the
// delivery log of the tenant.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { type Actor, CLOCK, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { RBAC, type RbacService } from '@launchwrighthq/rbac';
import type { InboxItem } from '../../services/inbox.mts';
import type { DeliveryRow } from '../../services/deliveries.mts';
import { PREFERENCE_ALL, type PreferenceCell } from '../../services/preferences.mts';
import { NOTIFY } from '../../tokens.mts';

const MODES = ['off', 'instant', 'hourly', 'daily'] as const;
const STATES = ['pending', 'sent', 'failed', 'skipped'] as const;

const userId = z.string().trim().min(1).max(200);
const paging = pageInput().shape;

export const definitionSchema = z.object({
  type: z.string(),
  channels: z.array(z.object({ channel: z.string(), defaultMode: z.enum(MODES) })),
  digestible: z.boolean(),
  urgent: z.boolean(),
  permission: z.string().nullable(),
  dedupe: z.boolean(),
});
export type DefinitionView = z.infer<typeof definitionSchema>;

export const preferenceCellSchema = z.object({
  type: z.string(),
  channel: z.string(),
  mode: z.enum(MODES),
  defaultMode: z.enum(MODES),
  custom: z.boolean(),
});
export type PreferenceCellView = z.infer<typeof preferenceCellSchema>;

export const preferencesSchema = z.object({ userId: z.string(), cells: z.array(preferenceCellSchema) });
export type PreferencesView = z.infer<typeof preferencesSchema>;

export const inboxItemSchema = z.object({
  id: z.string(),
  userId: z.string(),
  type: z.string(),
  title: z.string().nullable(),
  body: z.string(),
  link: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type InboxItemView = z.infer<typeof inboxItemSchema>;

/** A delivery row without the address and the payload: they can hold personal data. */
export const deliverySchema = z.object({
  id: z.string(),
  type: z.string(),
  userId: z.string(),
  channel: z.string(),
  state: z.enum(STATES),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  availableAt: z.string(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
});
export type DeliveryView = z.infer<typeof deliverySchema>;

/** The open and conversion rates of one type. A rate is null with nothing to divide by. */
export const typeRatesSchema = z.object({
  type: z.string(),
  sent: z.number().int(),
  opened: z.number().int(),
  convertible: z.number().int(),
  converted: z.number().int(),
  openRate: z.number().nullable(),
  conversionRate: z.number().nullable(),
});
export type TypeRatesView = z.infer<typeof typeRatesSchema>;

const periodSchema = z.object({ sent: z.number().int(), opened: z.number().int(), converted: z.number().int(), failed: z.number().int() });

/** The counts of the last `days` days and of the `days` days before, over every type. */
export const figuresSchema = z.object({ days: z.number().int(), current: periodSchema, prior: periodSchema });
export type NotificationFiguresView = z.infer<typeof figuresSchema>;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

function inboxView(r: InboxItem): InboxItemView {
  return { id: r.id, userId: r.userId, type: r.type, title: r.title, body: r.body, link: r.link, readAt: iso(r.readAt), createdAt: r.createdAt.toISOString() };
}

function deliveryView(r: DeliveryRow): DeliveryView {
  return {
    id: r.id,
    type: r.type,
    userId: r.userId,
    channel: r.channel,
    state: r.state as DeliveryView['state'],
    attempts: r.attempts,
    lastError: r.lastError,
    availableAt: r.availableAt.toISOString(),
    sentAt: iso(r.sentAt),
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * True when `user` holds a role assigned in `tenantId`. A global assignment does not count. The rbac
 * read API tells the two apart: a tenant role is assigned in its tenant only, a global role that
 * `rolesOf(user)` (global assignments) does not hold is assigned in the tenant, and for a global role
 * held both ways the assignment rows of `roleMembers` carry the tenant.
 */
async function assignedIn(rbac: RbacService, user: string, tenantId: string): Promise<boolean> {
  const held = await rbac.rolesOf(user, tenantId);
  if (held.length === 0) return false;
  if (held.some((r) => r.tenantId === tenantId)) return true;
  const global = new Set((await rbac.rolesOf(user)).map((r) => r.id));
  if (held.some((r) => !global.has(r.id))) return true;
  // A read of the assignment rows only. The actor's own leaves were checked by the endpoint gate.
  const reader: Actor = { userId: 'notify.console', tenantId, via: 'system' };
  for (const role of held) {
    if ((await rbac.roleMembers(reader, role.id, tenantId)).some((m) => m.userId === user && m.tenantId === tenantId)) return true;
  }
  return false;
}

/** True when the actor holds `leaf` through a global assignment (a system actor holds every leaf). */
async function holdsGlobally(rbac: RbacService, actor: Actor, leaf: string): Promise<boolean> {
  if (actor.via === 'system') return true;
  return (await rbac.permissionsOf(actor.userId)).has(leaf);
}

/**
 * The console reaches the preferences of `user` in the actor's tenant only. The user must hold a role
 * assigned in that tenant. A user with global roles only is reached only by an actor that holds
 * `leaf` through a global assignment. A global role of the user never counts as membership of the
 * tenant. Else 404 `notify.user.not-found`, so the console does not tell which users exist.
 */
async function assertMember(ctx: RequestContext, user: string, leaf: 'notify.read' | 'notify.send'): Promise<void> {
  const actor = rbacActor(ctx);
  const rbac = ctx.get(RBAC);
  if (await assignedIn(rbac, user, actor.tenantId)) return;
  if ((await rbac.rolesOf(user)).length > 0 && (await holdsGlobally(rbac, actor, leaf))) return;
  throw new HttpError(404, 'notify.user.not-found', `User "${user}" holds no role in this tenant`);
}

/** `refusing`, plus the preference refusals of `notify` (`notify.preference.channel`) as 400. */
function refused<T>(fn: () => Promise<T>): Promise<T> {
  return refusing(async () => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LaunchwrightError && !(err instanceof HttpError) && err.code.startsWith('notify.preference.')) {
        throw new HttpError(400, err.code, err.message, { cause: err });
      }
      throw err;
    }
  });
}

/** The preference matrix of `user` in the actor's tenant. */
async function cellsOf(ctx: RequestContext, user: string): Promise<PreferenceCell[]> {
  return ctx.get(NOTIFY).preferences.matrix(user, rbacActor(ctx).tenantId);
}

export const listDefinitions = endpoint({
  summary: 'List the registered notification types with their channels and defaults',
  tags: ['console'],
  output: z.array(definitionSchema),
  permission: 'notify.read',
  handle({ ctx }) {
    const catalog = ctx.get(NOTIFY).catalog;
    return catalog
      .all()
      .map((def) => ({
        type: def.type,
        channels: Object.keys(def.channels).map((channel) => ({ channel, defaultMode: catalog.defaultMode(def, channel) })),
        digestible: def.digestible,
        urgent: def.urgent ?? false,
        permission: def.permission ?? null,
        dedupe: def.dedupSubject !== undefined,
      }))
      .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  },
});

export const getPreferences = endpoint({
  summary: 'Read the preference matrix of a user',
  tags: ['console'],
  input: z.object({ userId }),
  output: preferencesSchema,
  permission: 'notify.read',
  async handle({ input, ctx }) {
    await assertMember(ctx, input.userId, 'notify.read');
    return { userId: input.userId, cells: await cellsOf(ctx, input.userId) };
  },
});

/**
 * Sets the mode of one cell in the actor's tenant. `mode: 'default'` deletes the row, so the
 * definition default applies again. The audit `before` hook runs before `handle`, so it does the
 * member check first: a refused call reads no preference and writes no audit row.
 */
export const putPreference = endpoint({
  summary: 'Set the mode of one notification type and channel for a user',
  tags: ['console'],
  input: z.object({ userId, type: z.string().min(1).max(200), channel: z.string().min(1).max(100), mode: z.enum([...MODES, 'default']) }),
  output: preferenceCellSchema,
  permission: 'notify.send',
  audit: {
    action: 'notify.preference.set',
    entity: 'notify.preference',
    entityId: (input) => `${input.userId}:${input.type}:${input.channel}`,
    before: async (input, ctx) => {
      await assertMember(ctx, input.userId, 'notify.send');
      return (await cellsOf(ctx, input.userId)).find((c) => c.type === input.type && c.channel === input.channel) ?? null;
    },
  },
  async handle({ input, ctx }) {
    await assertMember(ctx, input.userId, 'notify.send');
    // Only the user sets a switch: the answer and the audit row of this endpoint are of one cell.
    if (input.type === PREFERENCE_ALL || input.channel === PREFERENCE_ALL) throw new HttpError(400, 'notify.preference.channel', 'Name one type and one channel');
    const prefs = ctx.get(NOTIFY).preferences;
    const tenantId = rbacActor(ctx).tenantId;
    await refused(async () => {
      if (input.mode === 'default') {
        ctx.get(NOTIFY).catalog.get(input.type);
        await prefs.reset(input.userId, tenantId, input.type, input.channel);
      } else {
        await prefs.set(input.userId, tenantId, input.type, input.channel, input.mode);
      }
    });
    const cell = (await cellsOf(ctx, input.userId)).find((c) => c.type === input.type && c.channel === input.channel);
    if (cell === undefined) throw new HttpError(400, 'notify.preference.channel', `Notification "${input.type}" has no channel "${input.channel}"`);
    return cell;
  },
});

export const listInbox = endpoint({
  summary: 'List the in-app inbox of a user in this tenant, newest first',
  tags: ['console'],
  input: z.object({ userId, unread: z.boolean().optional(), ...paging }),
  output: z.object({ rows: z.array(inboxItemSchema), total: z.number().int() }),
  permission: 'notify.read',
  async handle({ input, ctx }) {
    const { rows, total } = await ctx.get(NOTIFY).inbox.page(input.userId, {
      tenantId: rbacActor(ctx).tenantId,
      page: input.page,
      pageSize: input.pageSize,
      ...(input.unread ? { unread: true } : {}),
    });
    return { rows: rows.map(inboxView), total };
  },
});

export const readInboxItem = endpoint({
  summary: 'Mark one inbox item of a user read',
  tags: ['console'],
  input: z.object({ id: z.string().uuid(), userId }),
  output: inboxItemSchema,
  permission: 'notify.send',
  audit: { action: 'notify.inbox.read', entity: 'notify.inbox' },
  async handle({ input, ctx }) {
    const inbox = ctx.get(NOTIFY).inbox;
    const tenantId = rbacActor(ctx).tenantId;
    if ((await inbox.get(input.userId, input.id, tenantId)) === undefined) {
      throw new HttpError(404, 'notify.inbox.not-found', `No inbox item ${input.id} of user "${input.userId}" in this tenant`);
    }
    await inbox.markRead(input.userId, [input.id]);
    const item = await inbox.get(input.userId, input.id, tenantId);
    if (item === undefined) throw new HttpError(404, 'notify.inbox.not-found', `Inbox item ${input.id} is gone`);
    return inboxView(item);
  },
});

const DAY = 86_400_000;

/**
 * The sent, opened and converted counts per type of the actor's tenant, of the deliveries created in
 * `[from, to)`. Default: the 30 days before now.
 */
export const listRates = endpoint({
  summary: 'List the open and conversion rates per notification type',
  tags: ['console'],
  input: z.object({ from: z.iso.datetime().optional(), to: z.iso.datetime().optional() }),
  output: z.array(typeRatesSchema),
  permission: 'notify.read',
  async handle({ input, ctx }) {
    const to = input.to !== undefined ? new Date(input.to) : ctx.get(CLOCK).date();
    const from = input.from !== undefined ? new Date(input.from) : new Date(to.getTime() - 30 * DAY);
    if (from.getTime() >= to.getTime()) throw new HttpError(400, 'notify.rates.range', 'from must be before to');
    return ctx.get(NOTIFY).rates({ tenantId: rbacActor(ctx).tenantId, from, to });
  },
});

/** The days of each period of `notificationFigures`. */
const FIGURE_DAYS = 30;

/**
 * The sent, opened, converted and failed counts of the actor's tenant, of the deliveries created in
 * the last 30 days and in the 30 days before.
 */
export const notificationFigures = endpoint({
  summary: 'Read the notification counts of the last 30 days and of the 30 days before',
  tags: ['console'],
  output: figuresSchema,
  permission: 'notify.read',
  async handle({ ctx }) {
    const now = ctx.get(CLOCK).date();
    const tenantId = rbacActor(ctx).tenantId;
    const start = new Date(now.getTime() - FIGURE_DAYS * DAY);
    const notify = ctx.get(NOTIFY);
    const [current, prior] = await Promise.all([notify.figures({ tenantId, from: start, to: now }), notify.figures({ tenantId, from: new Date(start.getTime() - FIGURE_DAYS * DAY), to: start })]);
    return { days: FIGURE_DAYS, current, prior };
  },
});

export const listDeliveries = endpoint({
  summary: 'List the notification deliveries of this tenant, newest first',
  tags: ['console'],
  input: z.object({
    state: z.enum(STATES).optional(),
    type: z.string().max(200).optional(),
    channel: z.string().max(100).optional(),
    userId: z.string().max(200).optional(),
    ...paging,
  }),
  output: z.object({ rows: z.array(deliverySchema), total: z.number().int() }),
  permission: 'notify.read',
  async handle({ input, ctx }) {
    const { rows, total } = await ctx.get(NOTIFY).deliveries.list({
      tenantId: rbacActor(ctx).tenantId,
      page: input.page,
      pageSize: input.pageSize,
      ...(input.state ? { state: input.state } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
    });
    return { rows: rows.map(deliveryView), total };
  },
});
