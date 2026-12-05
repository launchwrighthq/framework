// Preferences per tenant, user, type and channel, and the quiet window of each user.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Clock, type EventBus, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import { preferenceChanged, quietWindowChanged } from '../events.mts';
import { type DeliveryMode, preferences, quietWindows } from '../schema.mts';
import { isMode, type NotificationCatalog } from './catalog.mts';
import { isTimezone, minutesOf, type QuietWindow } from './time.mts';

/** One cell of the preference matrix of a user. */
export interface PreferenceCell {
  type: string;
  channel: string;
  /** The mode that applies: the user's row, else the default. */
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
 * The preference rows. A row overrides the default of one type and channel for one user in one
 * tenant. Each method takes the tenant: the rows of one tenant never apply in another. A null tenant
 * (a system notification) is `DEFAULT_TENANT_ID`.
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
   */
  async set(userId: string, tenantId: string | null, type: string, channel: string, mode: DeliveryMode, db: Db = this.db()): Promise<void> {
    const def = this.catalog.get(type);
    if (!Object.hasOwn(def.channels, channel)) {
      throw new LaunchwrightError('notify.preference.channel', `Notification "${type}" has no channel "${channel}".`, { context: { type, channel } });
    }
    if (!isMode(mode)) {
      throw new LaunchwrightError('notify.preference.mode', `Mode "${String(mode)}" is not off, instant, hourly or daily.`, { context: { type, channel } });
    }
    await db
      .insert(preferences)
      .values({ tenantId: preferenceTenant(tenantId), userId, type, channel, mode })
      .onConflictDoUpdate({ target: [preferences.tenantId, preferences.userId, preferences.type, preferences.channel], set: { mode, updatedAt: this.clock().date() } });
    await this.events()?.emit(preferenceChanged, { userId, tenantId: preferenceTenant(tenantId), type, channel, mode }, { tx: db });
  }

  /** Deletes the row of one cell in one tenant, so the default applies again. */
  async reset(userId: string, tenantId: string | null, type: string, channel: string): Promise<void> {
    const gone = await this.db()
      .delete(preferences)
      .where(
        and(eq(preferences.tenantId, preferenceTenant(tenantId)), eq(preferences.userId, userId), eq(preferences.type, type), eq(preferences.channel, channel)),
      )
      .returning({ id: preferences.id });
    if (gone.length > 0) await this.events()?.emit(preferenceChanged, { userId, tenantId: preferenceTenant(tenantId), type, channel, mode: null });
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
        const row = rows.find((r) => r.type === def.type && r.channel === channel);
        const defaultMode = this.catalog.defaultMode(def, channel);
        const mode = row && isMode(row.mode) ? row.mode : defaultMode;
        out.push({ type: def.type, channel, mode, defaultMode, custom: row !== undefined });
      }
    }
    return out;
  }

  /** The rows of some users for one type in one tenant: user id to channel to mode. */
  async modes(db: Db, userIds: string[], tenantId: string | null, type: string): Promise<Map<string, Map<string, DeliveryMode>>> {
    const out = new Map<string, Map<string, DeliveryMode>>();
    if (userIds.length === 0) return out;
    const rows = await db
      .select()
      .from(preferences)
      .where(and(eq(preferences.tenantId, preferenceTenant(tenantId)), inArray(preferences.userId, userIds), eq(preferences.type, type)));
    for (const r of rows) {
      if (!isMode(r.mode)) continue;
      const m = out.get(r.userId) ?? new Map<string, DeliveryMode>();
      m.set(r.channel, r.mode);
      out.set(r.userId, m);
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
