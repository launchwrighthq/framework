// The SQL of assignments and bans.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, notExists, or, sql } from 'drizzle-orm';
import { proxyAssignments as a, proxyBans as b, proxyExits as e } from '../schema.mts';
import type { ExitRow, ExitValues } from './exit-rows.mts';

export type AssignmentRow = typeof a.$inferSelect;
export type ReleaseReason = 'exit_invalid' | 'exit_expired' | 'banned' | 'chain_changed' | 'released';

/** An assignment that a release or a ban ended. */
export interface ReleasedRow {
  id: number;
  holder: string;
  task: string;
  exitId: string;
}

const RELEASED = { id: a.id, holder: a.holder, task: a.task, exitId: a.exitId };

/** A valid, unexpired, unbanned exit of a profile, with its live load in one task. */
export interface ExitLoad {
  exit: ExitRow;
  load: number;
}

export interface WriteRequest {
  task: string;
  holder: string;
  exitId: string;
  /** The values of a minted session row, written before the assignment. */
  mint?: ExitValues;
  maxPerExit?: number | undefined;
  /** The live row that the new one replaces. */
  old?: { id: number; reason: ReleaseReason } | undefined;
  now: Date;
}

/** The subjects whose bans apply to a request: the whole task, and the request subject. */
function subjects(subject: string | undefined): string[] {
  return subject ? ['', subject] : [''];
}

/** Reads and writes `proxy.assignments` and `proxy.bans`. */
export class AssignmentStore {
  constructor(private readonly db: Db) {}

  /** The live assignment of a holder in a task, with its exit row. */
  async live(task: string, holder: string): Promise<{ assignment: AssignmentRow; exit: ExitRow } | undefined> {
    const rows = await this.db
      .select({ assignment: a, exit: e })
      .from(a)
      .innerJoin(e, eq(e.id, a.exitId))
      .where(and(eq(a.task, task), eq(a.holder, holder), isNull(a.releasedAt)));
    return rows[0];
  }

  async banned(exitId: string, task: string, subject?: string): Promise<boolean> {
    const rows = await this.db
      .select({ exitId: b.exitId })
      .from(b)
      .where(and(eq(b.exitId, exitId), eq(b.task, task), inArray(b.subject, subjects(subject))))
      .limit(1);
    return rows.length > 0;
  }

  /** The exit address of the newest assignment of a holder in a task: the live one first. */
  async previousIp(task: string, holder: string): Promise<string | null> {
    const rows = await this.db
      .select({ exitIp: e.exitIp })
      .from(a)
      .innerJoin(e, eq(e.id, a.exitId))
      .where(and(eq(a.task, task), eq(a.holder, holder)))
      .orderBy(sql`${a.releasedAt} desc nulls first`, desc(a.id))
      .limit(1);
    return rows[0]?.exitIp ?? null;
  }

  /** The candidates of inventory profiles: valid, unexpired, unbanned exits with their load. */
  async candidates(task: string, profiles: readonly string[], subject: string | undefined, now: Date): Promise<ExitLoad[]> {
    if (profiles.length === 0) return [];
    const live = this.db
      .select({ exitId: a.exitId, n: sql<number>`count(*)::int`.as('n') })
      .from(a)
      .where(and(eq(a.task, task), isNull(a.releasedAt)))
      .groupBy(a.exitId)
      .as('live');
    const bans = this.db
      .select({ one: sql`1` })
      .from(b)
      .where(and(eq(b.exitId, e.id), eq(b.task, task), inArray(b.subject, subjects(subject))));
    const rows = await this.db
      .select({ exit: e, load: sql<number>`coalesce(${live.n}, 0)` })
      .from(e)
      .leftJoin(live, eq(live.exitId, e.id))
      .where(and(inArray(e.profile, [...profiles]), eq(e.valid, true), or(isNull(e.expiresAt), gt(e.expiresAt, now)), notExists(bans)));
    return rows.map((r) => ({ exit: r.exit, load: Number(r.load) }));
  }

  /**
   * The external ids that a new session of a gateway profile must not take: the live sessions of
   * every task, and the sessions banned for this task.
   */
  async takenSessions(profile: string, task: string, subject: string | undefined, now: Date): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ externalId: e.externalId })
      .from(e)
      .leftJoin(a, and(eq(a.exitId, e.id), isNull(a.releasedAt)))
      .leftJoin(b, and(eq(b.exitId, e.id), eq(b.task, task), inArray(b.subject, subjects(subject))))
      .where(and(eq(e.profile, profile), or(and(isNotNull(a.id), or(isNull(e.expiresAt), gt(e.expiresAt, now))), isNotNull(b.exitId))));
    return rows.map((r) => r.externalId);
  }

  /**
   * In one transaction: writes a minted exit, locks the exit row, checks
   * `maxPerExit`, releases the old row and inserts the new one. A lost race throws: a unique
   * violation of the live index, or `proxy.assign.full`. `oldReleased` is false when another
   * call released the old row first.
   */
  async write(req: WriteRequest): Promise<{ row: AssignmentRow; oldReleased: boolean }> {
    return this.db.transaction(async (tx) => {
      if (req.mint) {
        // The id comes from the profile and the external id, so the conflict row has the same id.
        await tx
          .insert(e)
          .values(req.mint)
          .onConflictDoUpdate({ target: [e.profile, e.externalId], set: { ...req.mint, revision: sql`${e.revision} + 1` } });
      }
      await tx.select({ id: e.id }).from(e).where(eq(e.id, req.exitId)).for('update');
      if (req.maxPerExit !== undefined) {
        const [row] = await tx
          .select({ n: count() })
          .from(a)
          .where(and(eq(a.task, req.task), eq(a.exitId, req.exitId), isNull(a.releasedAt)));
        if ((row?.n ?? 0) >= req.maxPerExit) {
          throw new LaunchwrightError('proxy.assign.full', `Exit ${req.exitId} holds ${req.maxPerExit} live assignments of task "${req.task}"`, {
            context: { task: req.task, exit: req.exitId },
          });
        }
      }
      const oldReleased = req.old !== undefined && (await this.releaseRow(req.old.id, req.old.reason, req.now, tx));
      const [inserted] = await tx.insert(a).values({ exitId: req.exitId, task: req.task, holder: req.holder, assignedAt: req.now }).returning();
      return { row: inserted as AssignmentRow, oldReleased };
    });
  }

  /** Releases one live row. False when it was released already. */
  async releaseRow(id: number, reason: ReleaseReason, now: Date, db: Db = this.db): Promise<boolean> {
    const rows = await db
      .update(a)
      .set({ releasedAt: now, releaseReason: reason })
      .where(and(eq(a.id, id), isNull(a.releasedAt)))
      .returning({ id: a.id });
    return rows.length > 0;
  }

  /** Releases the live row of a holder in a task. Undefined when there was none. */
  async release(task: string, holder: string, reason: ReleaseReason, now: Date): Promise<ReleasedRow | undefined> {
    const rows = await this.db
      .update(a)
      .set({ releasedAt: now, releaseReason: reason })
      .where(and(eq(a.task, task), eq(a.holder, holder), isNull(a.releasedAt)))
      .returning(RELEASED);
    return rows[0];
  }

  /**
   * Writes a ban. A ban of the whole task (`subject` `''`) also releases every live row of the
   * task on the exit, as `banned`. `banned` is false when the ban existed already.
   */
  async ban(exitId: string, task: string, subject: string, reason: string, now: Date): Promise<{ banned: boolean; released: ReleasedRow[] }> {
    return this.db.transaction(async (tx) => {
      const added = await tx.insert(b).values({ exitId, task, subject, reason, bannedAt: now }).onConflictDoNothing().returning({ exitId: b.exitId });
      if (subject !== '') return { banned: added.length > 0, released: [] };
      const released = await tx
        .update(a)
        .set({ releasedAt: now, releaseReason: 'banned' })
        .where(and(eq(a.exitId, exitId), eq(a.task, task), isNull(a.releasedAt)))
        .returning(RELEASED);
      return { banned: added.length > 0, released };
    });
  }

  /** The live assignments per exit inside one task, with profile and country. */
  async load(task: string): Promise<Array<{ exitId: string; profile: string; country: string | null; live: number }>> {
    const rows = await this.db
      .select({ exitId: e.id, profile: e.profile, country: e.country, live: count() })
      .from(a)
      .innerJoin(e, eq(e.id, a.exitId))
      .where(and(eq(a.task, task), isNull(a.releasedAt)))
      .groupBy(e.id, e.profile, e.country)
      .orderBy(e.id);
    return rows.map((r) => ({ ...r, live: Number(r.live) }));
  }
}
