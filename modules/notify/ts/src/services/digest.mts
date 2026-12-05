// The digest sweep: due digest items become one digest delivery per user, tenant, channel and address.
import { type Db, uuidv7 } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNull, max, min } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import { digestItems } from '../schema.mts';
import { DIGEST_TYPE } from './catalog.mts';
import type { DeliveryWriter } from './delivery-writer.mts';
import type { QuietWindows } from './preferences.mts';
import { inQuietWindow, nextLocal } from './time.mts';

const HOUR = 3_600_000;

interface DigestGroup {
  userId: string;
  tenantId: string | null;
  channel: string;
  address: string;
}

export interface DigestDeps {
  db: () => Db;
  settings: NotifyConfig;
  quiet: QuietWindows;
  writer: DeliveryWriter;
}

export class DigestSweep {
  constructor(private readonly deps: DigestDeps) {}

  /**
   * Rolls each due group of `mode` (one user, tenant, channel and address) into one digest delivery
   * with at most `digest.maxItems` items. An hourly group is due in the hour after its first item. A
   * daily group is due at `digest.dailyHour` local time after its first item. A group inside the
   * user's quiet window waits for a later sweep. Returns the number of digests.
   */
  async sweep(mode: 'hourly' | 'daily', now: Date): Promise<number> {
    const { settings } = this.deps;
    const db = this.deps.db();
    const groups = await db
      .select({
        userId: digestItems.userId,
        tenantId: digestItems.tenantId,
        channel: digestItems.channel,
        address: digestItems.address,
        oldest: min(digestItems.createdAt),
        timezone: max(digestItems.timezone),
      })
      .from(digestItems)
      .where(and(eq(digestItems.mode, mode), isNull(digestItems.deliveryId)))
      .groupBy(digestItems.userId, digestItems.tenantId, digestItems.channel, digestItems.address);
    const windows = await this.deps.quiet.of(db, [...new Set(groups.map((g) => g.userId))]);
    let sent = 0;
    for (const g of groups) {
      if (!g.oldest) continue;
      const oldest = new Date(g.oldest);
      const dueAt =
        mode === 'hourly'
          ? new Date(Math.floor(oldest.getTime() / HOUR) * HOUR + HOUR)
          : nextLocal(oldest, settings.digest.dailyHour * 60, g.timezone ?? settings.defaultTimezone);
      if (dueAt.getTime() > now.getTime()) continue;
      const window = windows.get(g.userId);
      if (window && !settings.quiet.exempt.includes(g.channel) && inQuietWindow(now, window)) continue;
      if (await db.transaction((tx) => this.roll(tx, mode, g, now))) sent += 1;
    }
    return sent;
  }

  /** Writes the digest delivery of one group and links its items. False when another sweep took them. */
  private async roll(tx: Db, mode: 'hourly' | 'daily', g: DigestGroup, now: Date): Promise<boolean> {
    const items = await tx
      .select()
      .from(digestItems)
      .where(
        and(
          eq(digestItems.mode, mode),
          isNull(digestItems.deliveryId),
          eq(digestItems.userId, g.userId),
          eq(digestItems.channel, g.channel),
          eq(digestItems.address, g.address),
          g.tenantId === null ? isNull(digestItems.tenantId) : eq(digestItems.tenantId, g.tenantId),
        ),
      )
      .orderBy(asc(digestItems.createdAt), asc(digestItems.id))
      .limit(this.deps.settings.digest.maxItems)
      .for('update', { skipLocked: true });
    const last = items.at(-1);
    if (!last) return false;
    const payload = { mode, items: items.map((i) => ({ type: i.type, payload: i.payload, at: i.createdAt.toISOString() })) };
    const draft = { tenantId: g.tenantId, source: `digest:${uuidv7()}`, type: DIGEST_TYPE, userId: g.userId, channel: g.channel, address: g.address, locale: last.locale, payload, availableAt: now, createdAt: now };
    const [d] = await this.deps.writer.writeDelivery(tx, [draft], now);
    if (!d) throw new LaunchwrightError('notify.digest.insert', 'The digest delivery row was not written.');
    await tx
      .update(digestItems)
      .set({ deliveryId: d.id })
      .where(
        inArray(
          digestItems.id,
          items.map((i) => i.id),
        ),
      );
    return true;
  }
}
