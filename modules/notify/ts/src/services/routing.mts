// The routing of one `notify()` request: permission, mutes, preferences, dedupe, send window, cap
// and quiet window, then the delivery and digest rows. Each read in the transaction covers every
// recipient of the request, so the count of notify statements does not grow with the recipients.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { PermanentJobError } from '@launchwrighthq/queue';
import { and, eq, gt, inArray, ne, notInArray, sql } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import type { StoredRecipient } from '../events.mts';
import type { RouteRequest } from '../jobs/route.job.mts';
import { deliveries, type DeliveryMode, digestItems } from '../schema.mts';
import type { AnyNotification, NotificationCatalog } from './catalog.mts';
import { type DeliveryDraft, type DeliveryWriter, insertChunks } from './delivery-writer.mts';
import { CAP_LOCK, DEDUPE_LOCK, lockKeys } from './locks.mts';
import type { Mutes } from './mutes.mts';
import type { NotifyDeps } from './notify-deps.mts';
import type { Preferences, QuietWindows } from './preferences.mts';
import { mergeProfiles, type RecipientProfile } from './recipients.mts';
import type { Subscriptions } from './subscriptions.mts';
import { capSlot, type QuietWindow, quietEnd, windowStart } from './time.mts';

/** What routing did with one request. */
export interface RouteResult {
  /** Delivery rows written. */
  queued: number;
  /** Of `queued`, the rows that wait for the end of a quiet window. */
  delayed: number;
  /** Rows not written because they fell inside a quiet window of a type with `quiet: 'drop'`. */
  quietDropped: number;
  /** Digest rows written. */
  buffered: number;
  /** Recipient channels dropped as a repeat of the dedupe key. */
  deduped: number;
  /** Recipient channels with mode `off`. */
  off: number;
  /** Recipient channels without an address. */
  unreachable: number;
  /** Recipients without the permission of the type. */
  denied: number;
  /** Recipients that muted the type or its subject. */
  muted: number;
  /** Of `queued`, the rows of an automatic type that wait for the send window or the cap. */
  held: number;
}

export interface RouterDeps {
  settings: NotifyConfig;
  deps: NotifyDeps;
  catalog: NotificationCatalog;
  preferences: Preferences;
  quiet: QuietWindows;
  subscriptions: Subscriptions;
  mutes: Mutes;
  writer: DeliveryWriter;
}

/** The facts of one request that every recipient shares. */
interface Plan {
  def: AnyNotification;
  source: string;
  payload: unknown;
  subject: string | undefined;
  conversionSubject: string | null;
  channels: string[];
  auto: boolean;
  capped: boolean;
  windowed: boolean;
  tenantId: string | null;
  now: Date;
}

/** One recipient that is not muted, with the send time of an automatic type. */
interface Target {
  userId: string;
  profile: RecipientProfile;
  locale: string;
  timezone: string;
  window: QuietWindow | undefined;
  planned: Date;
}

/** One recipient channel that is not off, has an address and is not a repeat of the dedupe key. */
interface Slot {
  target: Target;
  channel: string;
  mode: DeliveryMode;
  addresses: string[];
  dedupKey: string | null;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

const rowKey = (userId: string, channel: string, address: string): string => `${userId}\n${channel}\n${address}`;

export class Router {
  constructor(private readonly parts: RouterDeps) {}

  /**
   * Routes one request of `notify()`. A second run of the same request adds no row. An unknown type
   * or a payload that fails its schema throws `PermanentJobError`, so the job goes to `dead`.
   */
  async route(request: RouteRequest, tenantId: string | null, now: Date): Promise<RouteResult> {
    const plan = this.plan(request, tenantId, now);
    const result: RouteResult = { queued: 0, delayed: 0, quietDropped: 0, buffered: 0, deduped: 0, off: 0, unreachable: 0, denied: 0, muted: 0, held: 0 };
    const recipients = request.recipients as StoredRecipient[];
    const allowed = await this.permitted(plan.def, recipients, tenantId);
    result.denied = recipients.length - allowed.length;
    if (allowed.length === 0) return result;
    const ids = allowed.map((r) => r.userId);
    const resolved = await this.parts.deps.resolver().resolve(ids, { tenantId, channels: plan.channels });
    const profiles = new Map(resolved.map((p) => [p.userId, p]));
    const zones = plan.windowed ? await this.zonesOf(allowed, tenantId) : new Map<string, string>();
    await this.parts.deps.db().transaction(async (tx) => {
      const targets = await this.targets(tx, plan, allowed, profiles, zones, result);
      const slots = await this.slots(tx, plan, targets, result);
      await this.write(tx, plan, slots, result);
    });
    return result;
  }

  private plan(request: RouteRequest, tenantId: string | null, now: Date): Plan {
    const { type, requestId } = request;
    const { catalog } = this.parts;
    if (!catalog.has(type)) {
      throw new PermanentJobError(`Request ${requestId} names notification type "${type}", which is not registered.`, { context: { requestId, type } });
    }
    const def = catalog.get(type);
    const parsed = def.schema.safeParse(request.payload);
    if (!parsed.success) {
      throw new PermanentJobError(`Request ${requestId} carries a payload that fails the schema of "${type}".`, { cause: parsed.error, context: { requestId, type } });
    }
    const auto = catalog.isAuto(def);
    return {
      def,
      source: `request:${requestId}`,
      payload: request.payload,
      subject: def.dedupSubject ? def.dedupSubject(parsed.data) : undefined,
      conversionSubject: def.conversion?.subject?.(parsed.data) ?? null,
      channels: Object.keys(def.channels).filter((c) => request.channels === undefined || request.channels.includes(c)),
      auto,
      capped: auto && def.cap !== false,
      windowed: auto && def.sendWindow !== false,
      tenantId,
      now,
    };
  }

  /** The recipients that hold the permission of the type in the tenant, in one batch read. All of them for a type without one. */
  private async permitted(def: AnyNotification, recipients: StoredRecipient[], tenantId: string | null): Promise<StoredRecipient[]> {
    const permission = def.permission;
    if (!permission) return recipients;
    const held = await this.parts.deps.rbac().permissionsOfMany(
      recipients.map((r) => r.userId),
      tenantId ?? undefined,
    );
    return recipients.filter((r) => held.get(r.userId)?.has(permission) === true);
  }

  /**
   * The time zone of each recipient for the send window: the time zone of the `notify()` call,
   * then `timezonesOf` of the account module (`auth`), in one batch read. A recipient without
   * either gets none here.
   */
  private async zonesOf(recipients: StoredRecipient[], tenantId: string | null): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const accounts = this.parts.deps.accounts();
    const unknown: string[] = [];
    for (const r of recipients) {
      if (r.timezone !== undefined) out.set(r.userId, r.timezone);
      else unknown.push(r.userId);
    }
    if (accounts === undefined || unknown.length === 0) return out;
    for (const [userId, zone] of await accounts.timezonesOf(tenantId ?? DEFAULT_TENANT_ID, unknown)) out.set(userId, zone);
    return out;
  }

  /** The recipients that did not mute the type or its subject, with their profile, quiet window and send time. */
  private async targets(
    tx: Db,
    plan: Plan,
    allowed: StoredRecipient[],
    profiles: Map<string, RecipientProfile>,
    zones: Map<string, string>,
    result: RouteResult,
  ): Promise<Target[]> {
    const { settings, quiet, subscriptions, mutes, deps } = this.parts;
    const ids = allowed.map((r) => r.userId);
    const subChannels = plan.channels.filter((c) => deps.channels.driver(c).supports('subscriptions'));
    const windows = await quiet.of(tx, ids);
    const subs = await subscriptions.addresses(tx, ids, subChannels);
    const muted = await mutes.active(tx, ids, plan.def.type, plan.now);
    const out: Target[] = [];
    for (const r of allowed) {
      const mutedSubjects = muted.get(r.userId);
      if (mutedSubjects !== undefined && (mutedSubjects.has('') || (plan.subject !== undefined && mutedSubjects.has(plan.subject)))) {
        result.muted += 1;
        continue;
      }
      const profile = mergeProfiles(r.userId, [r as RecipientProfile, profiles.get(r.userId), { userId: r.userId, addresses: subs.get(r.userId) ?? {} }]);
      const window = windows.get(r.userId);
      const timezone = zones.get(r.userId) ?? profile.timezone ?? window?.timezone ?? settings.defaultTimezone;
      out.push({ userId: r.userId, profile, locale: profile.locale ?? settings.defaultLocale, timezone, window, planned: plan.now });
    }
    if (plan.auto) await this.schedule(tx, plan, out);
    return out;
  }

  /**
   * Sets the send time of each target of an automatic type: the first instant at or after `now`
   * inside the reader's send window that the cap allows. The cap reads the readers' other capped
   * rows, sent or planned, under a lock on each user, so two route jobs never plan one slot.
   */
  private async schedule(tx: Db, plan: Plan, targets: Target[]): Promise<void> {
    const taken = new Map<string, Date[]>();
    const ids = targets.map((t) => t.userId);
    if (plan.capped && ids.length > 0) {
      await lockKeys(tx, CAP_LOCK, ids);
      const sendAt = sql`coalesce(${deliveries.sentAt}, ${deliveries.availableAt})`;
      const rows = await tx
        .select({ userId: deliveries.userId, at: sql<Date>`min(${sendAt})` })
        .from(deliveries)
        .where(
          and(
            inArray(deliveries.userId, ids),
            eq(deliveries.capped, true),
            notInArray(deliveries.state, ['failed', 'skipped']),
            ne(deliveries.source, plan.source),
            gt(sendAt, new Date(plan.now.getTime() - 2 * DAY)),
          ),
        )
        .groupBy(deliveries.userId, deliveries.source);
      for (const r of rows) taken.set(r.userId, [...(taken.get(r.userId) ?? []), new Date(r.at)]);
    }
    for (const t of targets) t.planned = this.slotTime(plan, t.timezone, taken.get(t.userId) ?? []);
  }

  private slotTime(plan: Plan, timezone: string, taken: Date[]): Date {
    const { settings } = this.parts;
    const cap = { maxPerDay: settings.cap.maxPerDay, minGapMs: settings.cap.minGapHours * HOUR };
    let at = plan.now;
    // The window and the cap each move the time forward. A few rounds reach a time that both allow.
    for (let round = 0; round < 8; round += 1) {
      let next = plan.windowed ? windowStart(at, timezone, settings.sendWindow) : at;
      if (plan.capped) next = capSlot(next, taken, cap);
      if (next.getTime() === at.getTime()) break;
      at = next;
    }
    return at;
  }

  /** The recipient channels to write: not off, with an address, and not a repeat of the dedupe key. */
  private async slots(tx: Db, plan: Plan, targets: Target[], result: RouteResult): Promise<Slot[]> {
    const { catalog, preferences } = this.parts;
    const type = plan.def.type;
    const modes = await preferences.modes(
      tx,
      targets.map((t) => t.userId),
      plan.tenantId,
      type,
    );
    const out: Slot[] = [];
    for (const target of targets) {
      for (const channel of plan.channels) {
        const mode = modes.get(target.userId)?.get(channel) ?? catalog.defaultMode(plan.def, channel);
        if (mode === 'off') {
          result.off += 1;
          continue;
        }
        const addresses = channel === 'in-app' ? [target.userId] : (target.profile.addresses?.[channel] ?? []);
        if (addresses.length === 0) {
          result.unreachable += 1;
          continue;
        }
        out.push({ target, channel, mode, addresses, dedupKey: plan.subject === undefined ? null : `${type}:${plan.subject}:${target.userId}:${channel}` });
      }
    }
    const seen = await this.seen(
      tx,
      out.flatMap((s) => (s.dedupKey === null ? [] : [s.dedupKey])),
      plan.now,
    );
    const fresh = out.filter((s) => s.dedupKey === null || !seen.has(s.dedupKey));
    result.deduped += out.length - fresh.length;
    return fresh;
  }

  /** The keys that a delivery or digest row holds inside the dedupe window. Holds a lock on each key until the commit. */
  private async seen(tx: Db, keys: string[], now: Date): Promise<Set<string>> {
    const out = new Set<string>();
    if (this.parts.settings.dedupeWindowMs === 0 || keys.length === 0) return out;
    await lockKeys(tx, DEDUPE_LOCK, keys);
    const since = new Date(now.getTime() - this.parts.settings.dedupeWindowMs);
    const sent = await tx
      .selectDistinct({ key: deliveries.dedupKey })
      .from(deliveries)
      .where(and(inArray(deliveries.dedupKey, keys), gt(deliveries.createdAt, since)));
    const buffered = await tx
      .selectDistinct({ key: digestItems.dedupKey })
      .from(digestItems)
      .where(and(inArray(digestItems.dedupKey, keys), gt(digestItems.createdAt, since)));
    for (const r of [...sent, ...buffered]) if (r.key !== null) out.add(r.key);
    return out;
  }

  /** Writes the digest rows and the delivery rows of the slots, and counts them in `result`. */
  private async write(tx: Db, plan: Plan, slots: Slot[], result: RouteResult): Promise<void> {
    const { def, now, tenantId, source } = plan;
    const items: Array<typeof digestItems.$inferInsert> = [];
    const drafts: DeliveryDraft[] = [];
    const waits = new Map<string, { delayed: boolean; held: boolean }>();
    for (const { target, channel, mode, addresses, dedupKey } of slots) {
      const digest = def.digestible && (mode === 'hourly' || mode === 'daily');
      const end = digest || def.urgent || !target.window || this.parts.settings.quiet.exempt.includes(channel) ? null : quietEnd(target.planned, target.window);
      if (end !== null && def.quiet === 'drop') {
        result.quietDropped += addresses.length;
        continue;
      }
      for (const address of addresses) {
        const base = { tenantId, source, type: def.type, userId: target.userId, channel, address, locale: target.locale, payload: plan.payload, dedupKey, createdAt: now };
        if (digest) {
          items.push({ ...base, mode, timezone: target.timezone });
          continue;
        }
        const conversion = def.conversion?.event ?? null;
        drafts.push({ ...base, availableAt: end ?? target.planned, sourceKind: plan.auto ? 'auto' : 'instant', capped: plan.capped, tracked: true, conversion, conversionSubject: plan.conversionSubject });
        waits.set(rowKey(target.userId, channel, address), { delayed: end !== null, held: target.planned.getTime() > now.getTime() });
      }
    }
    for (const chunk of insertChunks(items)) {
      const added = await tx.insert(digestItems).values(chunk).onConflictDoNothing().returning({ id: digestItems.id });
      result.buffered += added.length;
    }
    for (const row of await this.parts.writer.writeDelivery(tx, drafts, now)) {
      const wait = waits.get(rowKey(row.userId, row.channel, row.address));
      result.queued += 1;
      if (wait?.delayed === true) result.delayed += 1;
      if (wait?.held === true) result.held += 1;
    }
  }
}
