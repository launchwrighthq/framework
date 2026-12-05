// Devices: the upsert from a launch report, the time zone rule, and the device name
// (browser, system, form).
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { devices, type Place, sessions, trustedBrowsers, users } from '../schema/index.mts';
import { authError } from './errors.mts';
import type { FoldHookRegistry } from './fold-hooks.mts';
import { parseUserAgent, validTimezone } from './place.mts';

export type DeviceRow = typeof devices.$inferSelect;

/** The surfaces of a device and a session. */
export const SURFACES = ['browser', 'pwa', 'miniapp', 'ios', 'android', 'console'] as const;
export type Surface = (typeof SURFACES)[number];

/** The longest `appVersion` of a device: the default of `auth.devices.appVersionMax`. */
export const APP_VERSION_MAX = 40;

/** The launch report of a client, `POST /auth/devices/seen`, with an `appVersion` of at most `appVersionMax` characters. */
export function deviceReportSchema(appVersionMax: number) {
  return z.object({
    deviceKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'must be 8 to 64 letters, digits, "_" or "-"'),
    surface: z.enum(SURFACES).default('browser'),
    timezone: z.string().max(64).optional(),
    locale: z.string().max(35).optional(),
    appVersion: z.string().max(appVersionMax).optional(),
    tgPlatform: z.string().max(40).optional(),
  });
}

/** The launch report of a client with the default `appVersion` limit. */
export const deviceReport = deviceReportSchema(APP_VERSION_MAX);
export type DeviceReport = z.input<typeof deviceReport>;

/** Whose device: a user, or a visitor before sign-in. */
export type DeviceOwner = { tenantId: string; userId: string; visitorId?: undefined } | { tenantId: string; visitorId: string; userId?: undefined };

export interface DeviceSettings {
  /** A report writes `last_seen_at` at most once per this time. */
  touchMs: number;
  /** `auth.timezone.default`. */
  defaultTimezone: string;
  /** `auth.devices.appVersionMax`. Default `APP_VERSION_MAX`. */
  appVersionMax?: number;
}

/** What `forget` gives to the caller, so it can end the sessions through `SessionService`. */
export type ForgetSessions = (tx: Db, deviceId: string) => Promise<void>;

export class DeviceService {
  /** The launch report schema with the `appVersion` limit of the settings. */
  readonly report: ReturnType<typeof deviceReportSchema>;

  constructor(
    protected readonly db: Db,
    readonly settings: DeviceSettings,
    protected readonly hooks: FoldHookRegistry,
    protected readonly clock: Clock = systemClock,
  ) {
    this.report = deviceReportSchema(this.appVersionMax);
  }

  /** The longest `appVersion` that a report may hold. */
  get appVersionMax(): number {
    return this.settings.appVersionMax ?? APP_VERSION_MAX;
  }

  protected ownerWhere(owner: DeviceOwner, key: string) {
    return and(
      eq(devices.tenantId, owner.tenantId),
      owner.userId !== undefined ? eq(devices.userId, owner.userId) : and(isNull(devices.userId), eq(devices.visitorId, owner.visitorId)),
      eq(devices.deviceKey, key),
    );
  }

  /**
   * Upserts the device of `(owner, deviceKey)` from a report, the user agent and the request place.
   * It writes at most once per `touchMs`, unless the report changes a fact. `isNew` is true for a
   * key the owner did not have, and for a forgotten device that reports again.
   */
  async seen(owner: DeviceOwner, raw: DeviceReport, place: Place, tx: Db = this.db): Promise<{ device: DeviceRow; isNew: boolean }> {
    const report = this.report.parse(raw);
    const now = this.clock.date();
    const ua = place.userAgent === undefined ? { form: 'unknown' as const } : parseUserAgent(place.userAgent);
    const clientZone = validTimezone(report.timezone) ? report.timezone : undefined;
    const edgeZone = place.timezone;
    const [found] = await tx.select().from(devices).where(this.ownerWhere(owner, report.deviceKey)).limit(1);
    if (found === undefined) {
      const [made] = await tx
        .insert(devices)
        .values({
          tenantId: owner.tenantId,
          userId: owner.userId ?? null,
          visitorId: owner.visitorId ?? null,
          deviceKey: report.deviceKey,
          surface: report.surface,
          browser: ua.browser ?? null,
          os: ua.os ?? null,
          form: ua.form,
          tgPlatform: report.tgPlatform ?? null,
          appVersion: report.appVersion ?? null,
          userAgent: place.userAgent ?? null,
          locale: report.locale ?? null,
          timezone: clientZone ?? edgeZone ?? null,
          tzSource: clientZone !== undefined ? 'client' : edgeZone !== undefined ? 'edge' : 'default',
          firstPlace: place,
          lastPlace: place,
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (made !== undefined) return { device: made, isNew: true };
      const [raced] = await tx.select().from(devices).where(this.ownerWhere(owner, report.deviceKey)).limit(1);
      if (raced === undefined) throw authError(500, 'auth.device.race', 'The device row vanished during the upsert');
      return { device: raced, isNew: false };
    }
    const forgotten = found.forgottenAt !== null;
    const zone = clientZone ?? (found.tzSource === 'client' ? found.timezone : (edgeZone ?? found.timezone));
    const tzSource = clientZone !== undefined ? 'client' : found.tzSource === 'client' ? 'client' : edgeZone !== undefined ? 'edge' : found.tzSource;
    const changed =
      forgotten ||
      zone !== found.timezone ||
      (report.appVersion ?? found.appVersion) !== found.appVersion ||
      (report.locale ?? found.locale) !== found.locale ||
      (place.ip !== undefined && place.ip !== found.lastPlace.ip);
    if (!changed && now.getTime() - found.lastSeenAt.getTime() < this.settings.touchMs) return { device: found, isNew: false };
    const [updated] = await tx
      .update(devices)
      .set({
        surface: report.surface,
        browser: ua.browser ?? found.browser,
        os: ua.os ?? found.os,
        form: ua.form === 'unknown' ? found.form : ua.form,
        tgPlatform: report.tgPlatform ?? found.tgPlatform,
        appVersion: report.appVersion ?? found.appVersion,
        userAgent: place.userAgent ?? found.userAgent,
        locale: report.locale ?? found.locale,
        timezone: zone,
        tzSource,
        lastPlace: place,
        lastSeenAt: now,
        forgottenAt: null,
      })
      .where(eq(devices.id, found.id))
      .returning();
    return { device: updated ?? found, isNew: forgotten };
  }

  /** Adds one to the session count of a device. */
  async countSession(deviceId: string, tx: Db = this.db): Promise<void> {
    await tx
      .update(devices)
      .set({ sessionCount: sql`${devices.sessionCount} + 1` })
      .where(eq(devices.id, deviceId));
  }

  /** The devices of a user that the user did not forget, last seen first. */
  list(tenantId: string, userId: string): Promise<DeviceRow[]> {
    return this.db
      .select()
      .from(devices)
      .where(and(eq(devices.tenantId, tenantId), eq(devices.userId, userId), isNull(devices.forgottenAt)))
      .orderBy(desc(devices.lastSeenAt), desc(devices.id));
  }

  /** One device of a user, or 404 `auth.device.unknown`. */
  async get(tenantId: string, userId: string, id: string): Promise<DeviceRow> {
    const [row] = await this.db
      .select()
      .from(devices)
      .where(and(eq(devices.tenantId, tenantId), eq(devices.userId, userId), eq(devices.id, id), isNull(devices.forgottenAt)))
      .limit(1);
    if (row === undefined) throw authError(404, 'auth.device.unknown', 'The device does not exist');
    return row;
  }

  /** Sets the label of a device of the user. An empty name clears it. */
  async rename(tenantId: string, userId: string, id: string, name: string, opts: WriteOptions = {}): Promise<DeviceRow> {
    if (opts.tx) return withTx(this, opts.tx).rename(tenantId, userId, id, name);
    await this.get(tenantId, userId, id);
    const label = name.trim();
    const [row] = await this.db
      .update(devices)
      .set({ name: label === '' ? null : label.slice(0, 60) })
      .where(eq(devices.id, id))
      .returning();
    return row as DeviceRow;
  }

  /**
   * Forgets a device of the user in one transaction: `endSessions` ends its sessions, its trusted
   * browsers are revoked, and each `forgetDevice` hook runs.
   */
  async forget(tenantId: string, userId: string, id: string, endSessions: ForgetSessions, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).forget(tenantId, userId, id, endSessions);
    await this.get(tenantId, userId, id);
    const now = this.clock.date();
    await this.db.transaction(async (tx) => {
      await tx.update(devices).set({ forgottenAt: now, name: null }).where(eq(devices.id, id));
      await endSessions(tx, id);
      await tx.update(trustedBrowsers).set({ revokedAt: now }).where(and(eq(trustedBrowsers.deviceId, id), isNull(trustedBrowsers.revokedAt)));
      for (const hook of this.hooks.list()) await hook.forgetDevice?.({ tx, tenantId, deviceId: id, userId, now });
    });
  }

  /**
   * The time zone of a user: the user setting, then the newest client
   * report of a device, then the newest edge value of a device or a session, then
   * `auth.timezone.default`.
   */
  async timezoneOf(tenantId: string, userId: string): Promise<string> {
    return (await this.timezonesOf(tenantId, [userId])).get(userId) ?? this.settings.defaultTimezone;
  }

  /**
   * The time zone of each user in `userIds`, with the rule of `timezoneOf`: one read of the users,
   * then one of the devices and one of the sessions for the users still without a time zone. The
   * count of reads does not grow with the users.
   */
  async timezonesOf(tenantId: string, userIds: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return out;
    const own = await this.db
      .select({ id: users.id, timezone: users.timezone })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)));
    for (const u of own) if (validTimezone(u.timezone)) out.set(u.id, u.timezone);
    await this.deviceZones(tenantId, ids.filter((id) => !out.has(id)), out);
    await this.sessionZones(tenantId, ids.filter((id) => !out.has(id)), out);
    for (const id of ids) if (!out.has(id)) out.set(id, this.settings.defaultTimezone);
    return out;
  }

  /** Sets in `out` the newest client report of a device of each user, else the newest edge value. */
  private async deviceZones(tenantId: string, ids: string[], out: Map<string, string>): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.db
      .select({ userId: devices.userId, timezone: devices.timezone, tzSource: devices.tzSource })
      .from(devices)
      .where(and(eq(devices.tenantId, tenantId), inArray(devices.userId, ids), isNull(devices.forgottenAt), isNotNull(devices.timezone)))
      .orderBy(desc(devices.lastSeenAt));
    const client = new Map<string, string>();
    const edge = new Map<string, string>();
    for (const d of rows) {
      if (d.userId === null || !validTimezone(d.timezone)) continue;
      if (d.tzSource === 'client' && !client.has(d.userId)) client.set(d.userId, d.timezone);
      if (!edge.has(d.userId)) edge.set(d.userId, d.timezone);
    }
    for (const id of ids) {
      const zone = client.get(id) ?? edge.get(id);
      if (zone !== undefined) out.set(id, zone);
    }
  }

  /** Sets in `out` the time zone of the newest session of each user, when it has a valid one. */
  private async sessionZones(tenantId: string, ids: string[], out: Map<string, string>): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.db
      .selectDistinctOn([sessions.userId], { userId: sessions.userId, place: sessions.place })
      .from(sessions)
      .where(and(eq(sessions.tenantId, tenantId), inArray(sessions.userId, ids)))
      .orderBy(sessions.userId, desc(sessions.lastSeenAt));
    for (const s of rows) if (validTimezone(s.place.timezone)) out.set(s.userId, s.place.timezone);
  }
}
