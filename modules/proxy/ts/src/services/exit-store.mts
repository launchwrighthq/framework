// The SQL of `proxy.exits`: the sync writes, the probe readings and the status counts.
import type { Db } from '@launchwrighthq/db';
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { proxyAssignments as a, proxyBans as b, proxyExits as e } from '../schema.mts';
import type { ExitRow, ExitValues } from './exit-rows.mts';

/** The counts of `lw proxy status`. No address and no secret. */
export interface StatusCounts {
  exits: Array<{ profile: string; country: string | null; valid: number }>;
  live: Array<{ profile: string; task: string; live: number }>;
  bans: Array<{ profile: string; bans: number }>;
}

export class ExitStore {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<ExitRow | undefined> {
    return (await this.db.select().from(e).where(eq(e.id, id)))[0];
  }

  /** Every row of a profile, valid or not. */
  async of(profile: string): Promise<ExitRow[]> {
    return this.db.select().from(e).where(eq(e.profile, profile)).orderBy(e.id);
  }

  /**
   * Writes new and changed rows and marks the listed rows seen, in one transaction. A changed row
   * with `bump` (a new endpoint or secret) gets `revision` plus 1. A ban lives in its own table,
   * so no write here clears it.
   */
  async upsert(added: ExitValues[], changed: Array<{ values: ExitValues; bump: boolean }>, seen: string[], now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (added.length > 0) await tx.insert(e).values(added);
      for (const { values, bump } of changed) {
        const { id, ...changes } = values;
        await tx
          .update(e)
          .set({ ...changes, ...(bump ? { revision: sql`${e.revision} + 1` } : {}) })
          .where(eq(e.id, id as string));
      }
      if (seen.length > 0) await tx.update(e).set({ valid: true, lastSeenAt: now, updatedAt: now }).where(inArray(e.id, seen));
    });
  }

  /** Marks rows invalid and releases their live assignments as `exit_invalid`. Gives the released count. */
  async invalidate(ids: string[], now: Date): Promise<number> {
    if (ids.length === 0) return 0;
    return this.db.transaction(async (tx) => {
      await tx.update(e).set({ valid: false, updatedAt: now }).where(inArray(e.id, ids));
      const released = await tx
        .update(a)
        .set({ releasedAt: now, releaseReason: 'exit_invalid' })
        .where(and(inArray(a.exitId, ids), isNull(a.releasedAt)))
        .returning({ id: a.id });
      return released.length;
    });
  }

  /** Writes what a passing probe saw. A new exit address adds 1 to `revision`. */
  async observe(id: string, exitIp: string, country: string | undefined, now: Date): Promise<void> {
    await this.db
      .update(e)
      .set({
        exitIp,
        ...(country !== undefined ? { country } : {}),
        revision: sql`case when ${e.exitIp} is distinct from ${exitIp} then ${e.revision} + 1 else ${e.revision} end`,
        updatedAt: now,
      })
      .where(eq(e.id, id));
  }

  /** Replaces the endpoint of a row after a rotation and adds 1 to `revision`. */
  async rotated(id: string, changes: Pick<ExitValues, 'exitIp' | 'host' | 'port'>, now: Date): Promise<void> {
    await this.db
      .update(e)
      .set({ ...changes, revision: sql`${e.revision} + 1`, updatedAt: now })
      .where(eq(e.id, id));
  }

  async status(): Promise<StatusCounts> {
    const exits = await this.db
      .select({ profile: e.profile, country: e.country, valid: count() })
      .from(e)
      .where(eq(e.valid, true))
      .groupBy(e.profile, e.country)
      .orderBy(e.profile, e.country);
    const live = await this.db
      .select({ profile: e.profile, task: a.task, live: count() })
      .from(a)
      .innerJoin(e, eq(e.id, a.exitId))
      .where(isNull(a.releasedAt))
      .groupBy(e.profile, a.task)
      .orderBy(e.profile, a.task);
    const bans = await this.db
      .select({ profile: e.profile, bans: count() })
      .from(b)
      .innerJoin(e, eq(e.id, b.exitId))
      .groupBy(e.profile)
      .orderBy(e.profile);
    return { exits, live, bans };
  }
}
