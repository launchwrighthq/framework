// The leases of managed bots: one row ties a managed bot of the pool to an owner of another module.
// Every write that moves a lease is a compare-and-set on its state or its version, so a second
// replica that runs the same write changes nothing.
import { type Db, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { bots, LEASE_STEPS, type LeaseRow, type LeaseStep, type LeaseSteps, leases } from '../../schema.mts';

export const LEASE_STATES = ['waiting', 'creating', 'attached', 'active', 'ended'] as const;
export type LeaseState = (typeof LEASE_STATES)[number];

/** The states that hold a managed bot: such a bot is not in the pool. */
export const HOLDING: readonly LeaseState[] = ['attached', 'active'];
/** The states that wait for a bot. */
export const WAITING: readonly LeaseState[] = ['waiting', 'creating'];

export interface Lease {
  id: string;
  tenantId: string;
  ownerKind: string;
  ownerId: string;
  name: string;
  suggestedUsername: string | null;
  botId: number | null;
  state: LeaseState;
  creatingBy: number | null;
  steps: LeaseSteps;
  version: number;
  linkRef: string | null;
  activatedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
}

export interface OpenLease {
  tenantId: string;
  ownerKind: string;
  ownerId: string;
  name: string;
  suggestedUsername?: string;
}

/** A managed bot of the pool: no lease holds it. */
export interface PooledBot {
  botId: number;
  username: string | null;
  ownerUserId: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The stored steps as a value: an unknown step name or shape reads as no step done. */
export function stepsOf(value: unknown): LeaseSteps {
  const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const done = Array.isArray(v.done) ? LEASE_STEPS.filter((s) => (v.done as unknown[]).includes(s)) : [];
  const f = typeof v.failed === 'object' && v.failed !== null ? (v.failed as Record<string, unknown>) : undefined;
  const step = f ? LEASE_STEPS.find((s) => s === f.step) : undefined;
  const steps: LeaseSteps = { done, failed: step && f ? { step, message: typeof f.message === 'string' ? f.message : '' } : null };
  const photo = v.photo as { message?: unknown } | null | undefined;
  if (photo === null) steps.photo = null;
  else if (typeof photo?.message === 'string') steps.photo = { message: photo.message };
  return steps;
}

export function leaseOf(row: LeaseRow): Lease {
  return {
    id: row.id,
    tenantId: row.tenantId,
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
    name: row.name,
    suggestedUsername: row.suggestedUsername,
    botId: row.botId,
    state: (LEASE_STATES as readonly string[]).includes(row.state) ? (row.state as LeaseState) : 'ended',
    creatingBy: row.creatingBy,
    steps: stepsOf(row.steps),
    version: row.version,
    linkRef: row.linkRef,
    activatedAt: row.activatedAt,
    endedAt: row.endedAt,
    createdAt: row.createdAt,
  };
}

/** The steps after a failure at `step`, or after a suspension (no step done). */
export function failedSteps(step: LeaseStep, message: string, done: readonly LeaseStep[] = []): LeaseSteps {
  return { done: [...done], failed: { step, message } };
}

export class LeaseStore {
  constructor(
    private readonly db: () => Db,
    private readonly clock: Pick<Clock, 'date'> = systemClock,
  ) {}

  private on(opts: WriteOptions): Db {
    return opts.tx ?? this.db();
  }

  /** Opens a lease that waits for a bot. */
  async open(input: OpenLease, opts: WriteOptions = {}): Promise<Lease> {
    const [row] = await this.on(opts)
      .insert(leases)
      .values({ tenantId: input.tenantId, ownerKind: input.ownerKind, ownerId: input.ownerId, name: input.name, suggestedUsername: input.suggestedUsername ?? null })
      .returning();
    return leaseOf(row as LeaseRow);
  }

  async get(id: string, opts: WriteOptions = {}): Promise<Lease | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.on(opts).select().from(leases).where(eq(leases.id, id));
    return row ? leaseOf(row) : undefined;
  }

  /** The leases of one owner, oldest first. */
  async ofOwner(tenantId: string, ownerKind: string, ownerId: string): Promise<Lease[]> {
    const rows = await this.db()
      .select()
      .from(leases)
      .where(and(eq(leases.tenantId, tenantId), eq(leases.ownerKind, ownerKind), eq(leases.ownerId, ownerId)))
      .orderBy(asc(leases.createdAt));
    return rows.map(leaseOf);
  }

  /** The lease that holds a bot now (`attached` or `active`), if any. */
  async heldOf(botId: number, opts: WriteOptions = {}): Promise<Lease | undefined> {
    const [row] = await this.on(opts)
      .select()
      .from(leases)
      .where(and(eq(leases.botId, botId), inArray(leases.state, [...HOLDING])));
    return row ? leaseOf(row) : undefined;
  }

  /** The active lease of a bot, if any: the lease that the bot serves. */
  async activeOf(botId: number): Promise<Lease | undefined> {
    const held = await this.heldOf(botId);
    return held?.state === 'active' ? held : undefined;
  }

  /** An operator opened the creation link in Telegram account `operatorId`. False when the lease does not wait. */
  async markCreating(id: string, operatorId: number): Promise<boolean> {
    if (!UUID.test(id)) return false;
    const rows = await this.db()
      .update(leases)
      .set({ state: 'creating', creatingBy: operatorId, creatingAt: this.clock.date(), version: sql`${leases.version} + 1` })
      .where(and(eq(leases.id, id), inArray(leases.state, [...WAITING]), isNull(leases.botId)))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /** Back to `waiting`: a creation that came later matches no lease. False when the lease is not `creating`. */
  async cancelCreation(id: string): Promise<boolean> {
    if (!UUID.test(id)) return false;
    const rows = await this.db()
      .update(leases)
      .set({ state: 'waiting', creatingBy: null, creatingAt: null, version: sql`${leases.version} + 1` })
      .where(and(eq(leases.id, id), eq(leases.state, 'creating'), isNull(leases.botId)))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /**
   * The lease takes bot `botId`, and its steps start over. With `creator`, the lease must still be
   * `creating` for that Telegram account: a cancelled creation is refused.
   */
  async attach(id: string, botId: number, opts: WriteOptions & { creator?: number } = {}): Promise<boolean> {
    if (!UUID.test(id)) return false;
    const from = opts.creator === undefined ? inArray(leases.state, [...WAITING]) : and(eq(leases.state, 'creating'), eq(leases.creatingBy, opts.creator));
    const rows = await this.on(opts)
      .update(leases)
      .set({ botId, state: 'attached', steps: { done: [], failed: null }, version: sql`${leases.version} + 1` })
      .where(and(eq(leases.id, id), isNull(leases.botId), from))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /** Writes `steps` while the lease still has `version`. False when another writer moved it. */
  async saveSteps(id: string, version: number, steps: LeaseSteps, opts: WriteOptions = {}): Promise<boolean> {
    const rows = await this.on(opts)
      .update(leases)
      .set({ steps, version: version + 1 })
      .where(and(eq(leases.id, id), eq(leases.version, version)))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /** Writes the photo outcome of a profile write into the steps, and keeps the other fields. */
  async savePhoto(id: string, photo: { message: string } | null, opts: WriteOptions = {}): Promise<boolean> {
    const rows = await this.on(opts)
      .update(leases)
      .set({ steps: sql`(case when jsonb_typeof(${leases.steps}) = 'object' then ${leases.steps} else '{"done":[],"failed":null}'::jsonb end) || jsonb_build_object('photo', ${JSON.stringify(photo)}::jsonb)`, version: sql`${leases.version} + 1` })
      .where(eq(leases.id, id))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /** Records the link that the owner made, while the lease has none. False when it has one. */
  async setLink(id: string, linkRef: string, opts: WriteOptions = {}): Promise<boolean> {
    const rows = await this.on(opts)
      .update(leases)
      .set({ linkRef })
      .where(and(eq(leases.id, id), isNull(leases.linkRef)))
      .returning({ id: leases.id });
    return rows.length > 0;
  }

  /** Ends a lease that is not ended. The lease as it was before, or undefined when it was ended already. */
  async end(id: string, opts: WriteOptions = {}): Promise<Lease | undefined> {
    if (!UUID.test(id)) return undefined;
    return this.on(opts).transaction(async (tx) => {
      const [before] = await tx.select().from(leases).where(eq(leases.id, id)).for('update');
      if (!before || before.state === 'ended') return undefined;
      await tx
        .update(leases)
        .set({ state: 'ended', endedAt: this.clock.date(), version: sql`${leases.version} + 1` })
        .where(eq(leases.id, id));
      return leaseOf(before);
    });
  }

  /**
   * Suspends every lease that holds bot `botId`: back to `attached`, with the token step failed by
   * `reason`. Run it in the transaction that locks the bot row. The leases it moved.
   */
  async suspendBot(botId: number, reason: string, opts: WriteOptions = {}): Promise<Lease[]> {
    const rows = await this.on(opts)
      .update(leases)
      .set({ state: 'attached', steps: failedSteps('token', reason), activatedAt: null, version: sql`${leases.version} + 1` })
      .where(and(eq(leases.botId, botId), inArray(leases.state, [...HOLDING])))
      .returning();
    return rows.map(leaseOf);
  }

  /**
   * The default matcher: the `creating` lease of this creator whose suggested username is the bot's
   * username, else the creator's only `creating` lease, else none (the bot stays in the pool).
   */
  async match(input: { tenantId: string; creatorId: number; username?: string | undefined }): Promise<string | undefined> {
    const waiting = await this.db()
      .select({ id: leases.id, suggested: leases.suggestedUsername })
      .from(leases)
      .where(and(eq(leases.tenantId, input.tenantId), eq(leases.state, 'creating'), eq(leases.creatingBy, input.creatorId), isNull(leases.botId)));
    const want = input.username?.toLowerCase();
    const same = want === undefined ? undefined : waiting.find((w) => w.suggested?.toLowerCase() === want);
    if (same) return same.id;
    return waiting.length === 1 ? waiting[0]?.id : undefined;
  }

  /** The managed bots of a tenant that no lease holds, by username. */
  async pool(tenantId: string): Promise<PooledBot[]> {
    const held = this.db()
      .select({ id: leases.id })
      .from(leases)
      .where(and(eq(leases.botId, bots.botId), inArray(leases.state, [...HOLDING])));
    const rows = await this.db()
      .select({ botId: bots.botId, username: bots.username, ownerUserId: bots.ownerUserId })
      .from(bots)
      .where(and(eq(bots.tenantId, tenantId), eq(bots.kind, 'managed'), eq(bots.active, true), notExists(held)))
      .orderBy(asc(bots.username));
    return rows;
  }
}
