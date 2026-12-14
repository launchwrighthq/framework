// The uptime target rows of the status app, in table `ops_status_target`.
import type { Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import { statusTargets } from '../schema.mts';
import type { TargetCounts } from './uptime-state.mts';

type Row = typeof statusTargets.$inferSelect;

const countsOf = (r: Row): TargetCounts => ({
  state: r.state,
  failCount: r.failCount,
  passCount: r.passCount,
  edgeFailCount: r.edgeFailCount,
  changedAt: r.changedAt,
  lastBatchAt: r.lastBatchAt,
  lastCheckAt: r.lastCheckAt,
});

/** One row of `ops_status_target`. */
export interface StoredTarget extends TargetCounts {
  name: string;
  url: string;
}

/** The target rows. Each change is one transaction that locks the row of its target. */
export class StatusTargetStore {
  constructor(private readonly db: Db) {}

  /**
   * Runs `step` on the row of `name` under `SELECT ... FOR UPDATE` and writes what it gives. A
   * missing row starts `unknown`. `step` gives undefined to write nothing. Gives the counts before
   * the step, or undefined when it wrote nothing.
   */
  async step(name: string, url: string, step: (prev: TargetCounts) => TargetCounts | undefined): Promise<TargetCounts | undefined> {
    return this.db.transaction(async (tx) => {
      await tx.insert(statusTargets).values({ name, url }).onConflictDoNothing({ target: statusTargets.name });
      const [row] = await tx.select().from(statusTargets).where(eq(statusTargets.name, name)).for('update');
      if (row === undefined) return undefined;
      const prev = countsOf(row);
      const next = step(prev);
      if (next === undefined) return undefined;
      await tx.update(statusTargets).set({ ...next, url }).where(eq(statusTargets.name, name));
      return prev;
    });
  }

  /** Puts `prev` back on the row of `name` while it still holds the batch of `at`. */
  async restore(name: string, prev: TargetCounts, at: Date): Promise<void> {
    await this.db
      .update(statusTargets)
      .set(prev)
      .where(and(eq(statusTargets.name, name), eq(statusTargets.lastBatchAt, at)));
  }

  async get(name: string): Promise<StoredTarget | undefined> {
    const [row] = await this.db.select().from(statusTargets).where(eq(statusTargets.name, name)).limit(1);
    return row === undefined ? undefined : { name: row.name, url: row.url, ...countsOf(row) };
  }
}
