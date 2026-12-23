// What went back of one reward source: a refund, a part of one, or a dispute. The state is stored
// also when the source has no reward yet, so an accrual that comes later reads it. The change and
// the accrual of one source take one lock, so neither misses the other on a second replica.
import type { Db } from '@launchwrighthq/db';
import { and, eq, sql } from 'drizzle-orm';
import { type SourceHoldState, type SourceReversalRow, sourceReversals } from '../schema.mts';

/** The advisory lock class of a reward source: `pg_advisory_xact_lock(SOURCE_LOCK, hashtext(source))`. */
const SOURCE_LOCK = 0x52465352;

/** One reward source, such as a payment. */
export interface SourceRef {
  tenantId: string;
  sourceKind: string;
  sourceId: string;
}

/** The part of a source that went back: all refunds so far, and the size of the source, both in its minor units. */
export interface RefundedPart {
  refundedMinor: bigint;
  ofMinor: bigint;
}

/** One change of a source. With `newest`, the source has no newer dispute than `ref`, so each other open one ends. */
export type SourceChange = { whole: true } | { refund: RefundedPart } | { ref: string; hold: SourceHoldState; newest?: boolean };

/** What the reversals of a source mean for its rewards. */
export interface SourceState {
  /** The whole source went back: it gives nothing. */
  whole: boolean;
  /** A dispute is open: its rewards cannot be claimed. */
  held: boolean;
  /** The part that went back, or null. */
  part: RefundedPart | null;
}

/** Holds the source until the transaction ends. */
export async function lockSource(tx: Db, s: SourceRef): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${SOURCE_LOCK}::int, hashtext(${`${s.tenantId}:${s.sourceKind}:${s.sourceId}`}))`);
}

function stateOf(row: Pick<SourceReversalRow, 'reversedAt' | 'refundedMinor' | 'ofMinor' | 'holds'>): SourceState {
  const { reversedAt, refundedMinor, ofMinor, holds } = row;
  return { whole: reversedAt !== null, held: Object.values(holds).includes('open'), part: ofMinor === null || refundedMinor === 0n ? null : { refundedMinor, ofMinor } };
}

async function rowOf(tx: Db, s: SourceRef): Promise<SourceReversalRow | undefined> {
  const r = sourceReversals;
  const [row] = await tx
    .select()
    .from(r)
    .where(and(eq(r.tenantId, s.tenantId), eq(r.sourceKind, s.sourceKind), eq(r.sourceId, s.sourceId)))
    .limit(1);
  return row;
}

/** The state of a source. Call `lockSource` first. */
export async function sourceState(tx: Db, s: SourceRef): Promise<SourceState> {
  const row = await rowOf(tx, s);
  return row === undefined ? { whole: false, held: false, part: null } : stateOf(row);
}

/**
 * Stores one change of a source and gives the state after it. The order of the changes does not
 * matter: the refunded total only grows, a whole reversal never ends, and a closed dispute never
 * opens again.
 */
export async function changeSource(tx: Db, s: SourceRef, change: SourceChange, now: Date): Promise<SourceState> {
  await lockSource(tx, s);
  const row = await rowOf(tx, s);
  let reversedAt = row?.reversedAt ?? null;
  let refundedMinor = row?.refundedMinor ?? 0n;
  let ofMinor = row?.ofMinor ?? null;
  const holds = { ...row?.holds };
  if ('whole' in change) reversedAt ??= now;
  else if ('refund' in change) {
    ofMinor = change.refund.ofMinor;
    if (change.refund.refundedMinor > refundedMinor) refundedMinor = change.refund.refundedMinor;
    if (refundedMinor >= ofMinor) {
      refundedMinor = ofMinor;
      reversedAt ??= now;
    }
  } else {
    if (holds[change.ref] !== 'closed') holds[change.ref] = change.hold;
    if (change.newest === true) for (const ref of Object.keys(holds)) if (ref !== change.ref) holds[ref] = 'closed';
  }
  const next = { reversedAt, refundedMinor, ofMinor, holds };
  const r = sourceReversals;
  await tx
    .insert(r)
    .values({ ...s, ...next, updatedAt: now })
    .onConflictDoUpdate({ target: [r.tenantId, r.sourceKind, r.sourceId], set: { ...next, updatedAt: now } });
  return stateOf(next);
}

/** Marks a source that gives no reward, so the recovery does not read it again. */
export async function markChecked(tx: Db, s: SourceRef, now: Date): Promise<void> {
  const r = sourceReversals;
  await tx
    .insert(r)
    .values({ tenantId: s.tenantId, sourceKind: s.sourceKind, sourceId: s.sourceId, checkedAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: [r.tenantId, r.sourceKind, r.sourceId], set: { checkedAt: now, updatedAt: now } });
}

/** What `part` takes of a reward of `amount`. The rest rounds down, so a reward never pays above its rate. */
export function reducedOf(amount: number, part: RefundedPart | null): number {
  if (part === null) return 0;
  return amount - Number((BigInt(amount) * (part.ofMinor - part.refundedMinor)) / part.ofMinor);
}
