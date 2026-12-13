// The invite counters of a user: how often the invite sheet opened and how often the link went out.
// The client reports both steps, so they count interest and never pay anything.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, sql } from 'drizzle-orm';
import { inviteCounters } from '../schema.mts';

/** The two counters of a user. */
export interface InviteCounts {
  opened: number;
  shared: number;
}

/** The step that a client reports. */
export type InviteStep = 'opened' | 'shared';

export class InviteCounterService {
  constructor(protected readonly db: Db) {}

  /** The counters of `userId`, zero for a user with no row. */
  async counts(tenantId: string, userId: string): Promise<InviteCounts> {
    const [row] = await this.db
      .select({ opened: inviteCounters.opened, shared: inviteCounters.shared })
      .from(inviteCounters)
      .where(and(eq(inviteCounters.tenantId, tenantId), eq(inviteCounters.userId, userId)))
      .limit(1);
    return row ?? { opened: 0, shared: 0 };
  }

  /** Adds one to the counter of `step` in one upsert, so two racing calls both count. Gives the counters after it. */
  async add(tenantId: string, userId: string, step: InviteStep, opts: WriteOptions = {}): Promise<InviteCounts> {
    if (opts.tx) return withTx(this, opts.tx).add(tenantId, userId, step);
    const column = step === 'opened' ? inviteCounters.opened : inviteCounters.shared;
    const [row] = await this.db
      .insert(inviteCounters)
      .values({ tenantId, userId, opened: step === 'opened' ? 1 : 0, shared: step === 'shared' ? 1 : 0 })
      .onConflictDoUpdate({ target: inviteCounters.userId, set: { [step]: sql`${column} + 1` } })
      .returning({ opened: inviteCounters.opened, shared: inviteCounters.shared });
    if (row === undefined) throw new LaunchwrightError('referrals.invite.counter', `The upsert of the ${step} counter of ${userId} gave no row.`, { context: { userId, step } });
    return row;
  }

  /** Adds the counters of `from` to those of `into` and deletes the row of `from`. A second run finds no row and writes nothing. */
  async moveTo(tenantId: string, from: string, into: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).moveTo(tenantId, from, into);
    const [gone] = await this.db
      .delete(inviteCounters)
      .where(and(eq(inviteCounters.tenantId, tenantId), eq(inviteCounters.userId, from)))
      .returning({ opened: inviteCounters.opened, shared: inviteCounters.shared });
    if (gone === undefined) return;
    await this.db
      .insert(inviteCounters)
      .values({ tenantId, userId: into, opened: gone.opened, shared: gone.shared })
      .onConflictDoUpdate({ target: inviteCounters.userId, set: { opened: sql`${inviteCounters.opened} + ${gone.opened}`, shared: sql`${inviteCounters.shared} + ${gone.shared}` } });
  }
}
