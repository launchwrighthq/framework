// The rows of `userbots.accounts` under a lease. Every move is one conditional UPDATE, so a second
// server that runs the same move changes nothing.
import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import type { EventBus } from '@launchwrighthq/kernel';
import { and, eq, inArray, isNotNull, isNull, lte, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { accountLost } from '../events.mts';
import { type AccountRow, accounts, peers } from '../schema.mts';
import { type CallKind, type Candidate, utcDay } from './day.mts';

/** An account that one call holds. `row` is the state at the lease. */
export interface Lease {
  row: AccountRow;
  holder: string;
  until: Date;
}

/** What a call leaves on its account. */
export interface Outcome {
  /** The renewed session, sealed. It replaces the session that the call used, and no newer one. */
  sessionEnc?: string;
  ok?: boolean;
  error?: string;
  restUntil?: Date;
  username?: string | null;
}

/** The time has come, or no time is set. */
const over = (column: typeof accounts.leasedUntil | typeof accounts.restUntil, now: Date): SQL => or(isNull(column), lte(column, now)) as SQL;

const serving = (apps: readonly string[]): SQL => and(eq(accounts.state, 'active'), isNotNull(accounts.sessionEnc), inArray(accounts.app, [...apps])) as SQL;

const usable = (apps: readonly string[], now: Date): SQL => and(serving(apps), over(accounts.restUntil, now)) as SQL;

export class AccountStore {
  constructor(private readonly db: Db) {}

  async find(id: string): Promise<AccountRow | undefined> {
    const [row] = await this.db.select().from(accounts).where(eq(accounts.id, id));
    return row;
  }

  async list(): Promise<AccountRow[]> {
    return this.db.select().from(accounts).orderBy(accounts.label);
  }

  /** The accounts that a call can lease now, without `tried`. `target` is the id of a peer. */
  async candidates(apps: readonly string[], now: Date, opts: { target?: string | undefined; tried?: readonly string[] } = {}): Promise<Array<Candidate<AccountRow>>> {
    if (apps.length === 0) return [];
    const { target, tried = [] } = opts;
    return this.withPeer(and(usable(apps, now), over(accounts.leasedUntil, now), tried.length === 0 ? undefined : notInArray(accounts.id, [...tried])) as SQL, target);
  }

  /** The active accounts that hold a session of a configured app, at rest or leased ones too. */
  async active(apps: readonly string[], target?: string): Promise<Array<Candidate<AccountRow>>> {
    return apps.length === 0 ? [] : this.withPeer(serving(apps), target);
  }

  private async withPeer(where: SQL, target: string | undefined): Promise<Array<Candidate<AccountRow>>> {
    const rows = await this.db
      .select({ account: accounts, peerId: peers.peerId })
      .from(accounts)
      .leftJoin(peers, and(eq(peers.accountId, accounts.id), eq(peers.peerId, target ?? '')))
      .where(where)
      .orderBy(accounts.id);
    return rows.map(({ account, peerId }) => ({ ...account, holdsPeer: peerId !== null }));
  }

  /** Takes the lease of an account that can take a call. Undefined when another caller was faster. */
  async lease(id: string, apps: readonly string[], now: Date, until: Date): Promise<Lease | undefined> {
    return apps.length === 0 ? undefined : this.take(and(eq(accounts.id, id), usable(apps, now), over(accounts.leasedUntil, now)) as SQL, until);
  }

  /** Takes the lease of an account in any state, for an operator. */
  async leaseAny(id: string, now: Date, until: Date): Promise<Lease | undefined> {
    return this.take(and(eq(accounts.id, id), over(accounts.leasedUntil, now)) as SQL, until);
  }

  private async take(where: SQL, until: Date): Promise<Lease | undefined> {
    const holder = randomUUID();
    const [row] = await this.db.update(accounts).set({ leasedUntil: until, leasedBy: holder }).where(where).returning();
    return row === undefined ? undefined : { row, holder, until };
  }

  /** Moves the end of the lease. False when the lease is gone. */
  async extend(lease: Lease, until: Date): Promise<boolean> {
    const rows = await this.db.update(accounts).set({ leasedUntil: until }).where(this.held(lease)).returning({ id: accounts.id });
    return rows.length > 0;
  }

  /**
   * Counts one call before it is sent, starts the gap and moves the end of the lease. The day never
   * goes back: a server whose clock is behind counts on the later day. Undefined when the lease is gone.
   */
  async count(lease: Lease, kind: CallKind, now: Date, until: Date): Promise<AccountRow | undefined> {
    const day = utcDay(now);
    const next = (column: typeof accounts.lookupsToday | typeof accounts.callsToday, add: number): SQL => sql`case when ${accounts.usageDay} >= ${day} then ${column} + ${add} else ${add} end`;
    const [row] = await this.db
      .update(accounts)
      .set({
        usageDay: sql`case when ${accounts.usageDay} > ${day} then ${accounts.usageDay} else ${day} end`,
        lookupsToday: next(accounts.lookupsToday, kind === 'lookup' ? 1 : 0),
        callsToday: next(accounts.callsToday, kind === 'call' ? 1 : 0),
        lastCallAt: now,
        leasedUntil: until,
      })
      .where(this.held(lease))
      .returning();
    return row;
  }

  /** Writes the outcome of a call and gives the lease back. */
  async release(lease: Lease, now: Date, outcome: Outcome = {}): Promise<void> {
    const { sessionEnc, ok, error, restUntil, username } = outcome;
    const used = lease.row.sessionEnc;
    await this.db
      .update(accounts)
      .set({
        leasedUntil: null,
        leasedBy: null,
        ...(sessionEnc !== undefined && used !== null ? { sessionEnc: sql`case when ${accounts.sessionEnc} = ${used} then ${sessionEnc} else ${accounts.sessionEnc} end` } : {}),
        ...(ok ? { lastOkAt: now } : {}),
        ...(error !== undefined ? { lastError: error, lastErrorAt: now } : {}),
        ...(restUntil !== undefined ? { restUntil } : {}),
        ...(username !== undefined ? { username } : {}),
      })
      .where(this.held(lease));
  }

  /**
   * Telegram ended the session that the call used: the state changes, the dead session goes, and
   * `userbots.account_lost` is written once. A newer session of a sign-in in between stays.
   */
  async lose(lease: Lease, fault: { kind: 'signed_out' | 'banned'; name: string }, now: Date, events: Pick<EventBus, 'emit'>): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(accounts)
        .set({ state: fault.kind, sessionEnc: null, lastError: fault.name, lastErrorAt: now })
        .where(and(eq(accounts.id, lease.row.id), eq(accounts.sessionEnc, lease.row.sessionEnc ?? '')))
        .returning({ id: accounts.id, label: accounts.label });
      if (row === undefined) return false;
      await events.emit(accountLost, { accountId: row.id, label: row.label, state: fault.kind, reason: fault.name }, { tx });
      return true;
    });
  }

  private held(lease: Lease): SQL {
    return and(eq(accounts.id, lease.row.id), eq(accounts.leasedBy, lease.holder)) as SQL;
  }
}
