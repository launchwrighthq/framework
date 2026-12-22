// Preferences per tenant, user, type and channel, and the quiet window of each user.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Clock, type EventBus, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { preferenceChanged, quietWindowChanged } from '../events.mts';
import { type DeliveryMode, preferences, quietWindows } from '../schema.mts';
import { isMode, type NotificationCatalog } from './catalog.mts';
import { isTimezone, minutesOf, type QuietWindow } from './time.mts';

/** The type of a switch over every type of a channel, and the channel of a switch over every channel of a type. */
export const PREFERENCE_ALL = '*';

/** A switch of a user: `type` or `channel` is `PREFERENCE_ALL`. */
export interface PreferenceSwitch {
  type: string;
  channel: string;
  mode: DeliveryMode;
}

/** One cell of the preference matrix of a user. */
export interface PreferenceCell {
  type: string;
  channel: string;
  /** The mode that applies: the user's row, else a switch that covers the cell, else the default. */
  mode: DeliveryMode;
  /** The default of the definition. */
  defaultMode: DeliveryMode;
  /** True when the user has a row for this cell. */
  custom: boolean;
}

/** The tenant of the preference rows of a notification in `tenantId`. Null (no tenant) is `DEFAULT_TENANT_ID`. */
export function preferenceTenant(tenantId: string | null): string {
  return tenantId ?? DEFAULT_TENANT_ID;
}

/**
 * The mode of one cell from the rows of a user, or undefined for the default. The row of the cell
 * wins. Of two switches that cover it, `off` wins, then the switch of the type.
 */
function modeOf(rows: ReadonlyArray<{ type: string; channel: string; mode: string }>, type: string, channel: string): DeliveryMode | undefined {
  const at = (t: string, c: string): DeliveryMode | undefined => {
    const mode = rows.find((r) => r.type === t && r.channel === c)?.mode;
    return isMode(mode) ? mode : undefined;
  };
  const cell = at(type, channel);
  if (cell !== undefined) return cell;
  const ofType = at(type, PREFERENCE_ALL);
  const ofChannel = at(PREFERENCE_ALL, channel);
  return ofType === 'off' || ofChannel === 'off' ? 'off' : (ofType ?? ofChannel);
}

/**
 * The preference rows. A row overrides the default of one type and channel for one user in one
 * tenant. Each method takes the tenant: the rows of one tenant never apply in another. A null tenant
 * (a system notification) is `DEFAULT_TENANT_ID`.
 *
 * A switch is a row with `PREFERENCE_ALL` as the type or the channel. It covers the cells of the
 * types and channels that exist now and those that a later release adds.
 */
export class Preferences {
  constructor(
    private readonly db: () => Db,
    private readonly catalog: NotificationCatalog,
    private readonly clock: () => Clock = () => systemClock,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  /**
   * Sets the mode of one cell. Throws `notify.type.unknown`, `notify.preference.channel` for a channel
   * that the type does not have, and `notify.preference.mode` for an unknown mode.
   *
   * With `PREFERENCE_ALL` as the type or the channel it sets a switch, and deletes the rows of the
   * cells that the switch covers, so the last choice of the user applies. A cell that is `off` stays:
   * it can be an unsubscribe from a mail, and no switch may undo that. A later `set` of one cell
   * wins over the switch. `preferenceChanged` then goes out once, with `PREFERENCE_ALL`.
   */
  async set(userId: string, tenantId: string | null, type: string, channel: string, mode: DeliveryMode, db: Db = this.db()): Promise<void> {
    this.checkCell(type, channel);
    if (!isMode(mode)) {
      throw new LaunchwrightError('notify.preference.mode', `Mode "${String(mode)}" is not off, instant, hourly or daily.`, { context: { type, channel } });
    }
    const tenant = preferenceTenant(tenantId);
    const covered =
      type === PREFERENCE_ALL
        ? and(eq(preferences.channel, channel), ne(preferences.type, PREFERENCE_ALL), ne(preferences.mode, 'off'))
        : channel === PREFERENCE_ALL
          ? and(eq(preferences.type, type), ne(preferences.channel, PREFERENCE_ALL), ne(preferences.mode, 'off'))
          : undefined;
    await db.transaction(async (tx) => {
      if (covered !== undefined) await tx.delete(preferences).where(and(eq(preferences.tenantId, tenant), eq(preferences.userId, userId), covered));
      await tx
        .insert(preferences)
        .values({ tenantId: tenant, userId, type, channel, mode })
        .onConflictDoUpdate({ target: [preferences.tenantId, preferences.userId, preferences.type, preferences.channel], set: { mode, updatedAt: this.clock().date() } });
    });
    await this.events()?.emit(preferenceChanged, { userId, tenantId: preferenceTenant(tenantId), type, channel, mode }, { tx: db });
  }

  private checkCell(type: string, channel: string): void {
    const defs = type === PREFERENCE_ALL ? this.catalog.all() : [this.catalog.get(type)];
    if (channel === PREFERENCE_ALL && type !== PREFERENCE_ALL) return;
    if (defs.some((def) => Object.hasOwn(def.channels, channel))) return;
    const why = type === PREFERENCE_ALL ? `No notification type has channel "${channel}".` : `Notification "${type}" has no channel "${channel}".`;
    throw new LaunchwrightError('notify.preference.channel', why, { context: { type, channel } });
  }

  /** Deletes the row of one cell, or a switch, in one tenant, so the default applies again. */
  async reset(userId: string, tenantId: string | null, type: string, channel: string): Promise<void> {
    const gone = await this.db()
      .delete(preferences)
      .where(
        and(eq(preferences.tenantId, preferenceTenant(tenantId)), eq(preferences.userId, userId), eq(preferences.type, type), eq(preferences.channel, channel)),
      )
      .returning({ id: preferences.id });
    if (gone.length > 0) await this.events()?.emit(preferenceChanged, { userId, tenantId: preferenceTenant(tenantId), type, channel, mode: null });
  }

  /** The switches of one user in one tenant, for a settings screen. */
  async switches(userId: string, tenantId: string | null): Promise<PreferenceSwitch[]> {
    const rows = await this.db()
      .select()
      .from(preferences)
      .where(and(eq(preferences.tenantId, preferenceTenant(tenantId)), eq(preferences.userId, userId)));
    return rows.flatMap(({ type, channel, mode }) => ((type === PREFERENCE_ALL || channel === PREFERENCE_ALL) && isMode(mode) ? [{ type, channel, mode }] : []));
  }

  /** The matrix of every registered type and channel for one user in one tenant, for a settings screen. */
  async matrix(userId: string, tenantId: string | null): Promise<PreferenceCell[]> {
    const rows = await this.db()
      .select()
      .from(preferences)
      .where(and(eq(preferences.tenantId, preferenceTenant(tenantId)), eq(preferences.userId, userId)));
    const out: PreferenceCell[] = [];
    for (const def of this.catalog.all()) {
      for (const channel of Object.keys(def.channels)) {
        const defaultMode = this.catalog.defaultMode(def, channel);
        const custom = rows.some((r) => r.type === def.type && r.channel === channel);
        out.push({ type: def.type, channel, mode: modeOf(rows, def.type, channel) ?? defaultMode, defaultMode, custom });
      }
    }
    return out;
  }

  /** The modes that some users chose for the channels of one type in one tenant, by a cell or a switch: user id to channel to mode. */
  async modes(db: Db, userIds: string[], tenantId: string | null, type: string): Promise<Map<string, Map<string, DeliveryMode>>> {
    const out = new Map<string, Map<string, DeliveryMode>>();
    if (userIds.length === 0) return out;
    const rows = await db
      .select()
      .from(preferences)
      .where(and(eq(preferences.tenantId, preferenceTenant(tenantId)), inArray(preferences.userId, userIds), inArray(preferences.type, [type, PREFERENCE_ALL])));
    const byUser = new Map<string, typeof rows>();
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
    const channels = Object.keys(this.catalog.get(type).channels);
    for (const [userId, own] of byUser) {
      const modes = channels.flatMap((channel) => {
        const mode = modeOf(own, type, channel);
        return mode === undefined ? [] : [[channel, mode] as const];
      });
      out.set(userId, new Map(modes));
    }
    return out;
  }
}

/** The quiet windows of users. A window has no tenant: it applies in each tenant of the user. */
export class QuietWindows {
  constructor(
    private readonly db: () => Db,
    private readonly clock: () => Clock = () => systemClock,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  /**
   * Sets the window of a user. Throws `notify.quiet.invalid` for a time that is not `HH:MM` or an
   * unknown time zone.
   */
  async set(userId: string, w: QuietWindow): Promise<void> {
    minutesOf(w.start);
    minutesOf(w.end);
    if (!isTimezone(w.timezone)) {
      throw new LaunchwrightError('notify.quiet.invalid', `"${w.timezone}" is not a known IANA time zone.`, { context: { value: w.timezone } });
    }
    await this.db()
      .insert(quietWindows)
      .values({ userId, timezone: w.timezone, start: w.start, end: w.end })
      .onConflictDoUpdate({ target: quietWindows.userId, set: { timezone: w.timezone, start: w.start, end: w.end, updatedAt: this.clock().date() } });
    await this.events()?.emit(quietWindowChanged, { userId, window: { timezone: w.timezone, start: w.start, end: w.end } });
  }

  async get(userId: string): Promise<QuietWindow | null> {
    const [row] = await this.db().select().from(quietWindows).where(eq(quietWindows.userId, userId));
    return row ? { timezone: row.timezone, start: row.start, end: row.end } : null;
  }

  async clear(userId: string): Promise<void> {
    const gone = await this.db().delete(quietWindows).where(eq(quietWindows.userId, userId)).returning({ userId: quietWindows.userId });
    if (gone.length > 0) await this.events()?.emit(quietWindowChanged, { userId, window: null });
  }

  /** The windows of some users, by user id. */
  async of(db: Db, userIds: string[]): Promise<Map<string, QuietWindow>> {
    const out = new Map<string, QuietWindow>();
    if (userIds.length === 0) return out;
    for (const r of await db.select().from(quietWindows).where(inArray(quietWindows.userId, userIds))) {
      out.set(r.userId, { timezone: r.timezone, start: r.start, end: r.end });
    }
    return out;
  }
}
