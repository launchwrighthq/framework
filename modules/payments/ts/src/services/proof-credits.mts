// Credit per piece of on-chain evidence: what each settled payment took from one fill transaction.
// Two payments whose proofs share a transaction split what it carried, and never both take it.
import { type Db, lockClass } from '@launchwrighthq/db';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { SettlementProof } from '../drivers/payment/contract.mts';
import { credits, payments } from '../schema.mts';
import { SETTLED } from './payment-rules.mts';

/** The advisory lock class of one piece of evidence, so two payments never consume one fill twice. */
export const PROOF_LOCK = lockClass('payments.proof');

/** What one payment takes from one piece of evidence, in minor units of the payment currency. */
export interface ProofCredit {
  ref: string;
  minor: bigint;
}

/** The pieces of a proof in `currency`. A proof with no `parts` is one piece. */
function partsIn(proof: SettlementProof, currency: string): Array<{ ref: string; minor: bigint }> {
  const parts = proof.parts ?? [{ ref: proof.proof, received: proof.received }];
  return parts.filter((p) => p.received.currency === currency).map((p) => ({ ref: p.ref, minor: p.received.minor }));
}

/**
 * The refs that a stored proof string names: `<prefix>:<a>,<b>` gives `<prefix>:<a>` and
 * `<prefix>:<b>`, the refs of the relay parts. Any other string is one ref.
 */
export function proofRefs(proof: string): string[] {
  const colon = proof.indexOf(':');
  if (colon < 0 || !proof.includes(',', colon)) return [proof];
  const prefix = proof.slice(0, colon);
  return [...new Set(proof.slice(colon + 1).split(',').filter((h) => h !== ''))].map((h) => `${prefix}:${h}`);
}

/** What the other settled payments of the driver took from each ref, in `currency`. */
async function takenElsewhere(tx: Db, name: string, paymentId: string, currency: string, refs: string[]): Promise<Map<string, bigint>> {
  const rows = await tx
    .select({ ref: credits.ref, amount: credits.amount })
    .from(credits)
    .innerJoin(payments, eq(payments.id, credits.paymentId))
    .where(and(eq(credits.driver, name), inArray(credits.ref, refs), eq(credits.currency, currency), ne(credits.paymentId, paymentId), inArray(payments.state, [...SETTLED])));
  const taken = new Map<string, bigint>();
  for (const r of rows) taken.set(r.ref, (taken.get(r.ref) ?? 0n) + r.amount);
  return taken;
}

/**
 * Locks each ref of the proof in sorted order for the transaction, then gives what is left of each
 * after the other settled payments, and the credits that pay `price` from it. `take` is empty when
 * the rest does not cover the price.
 */
export async function claimProof(tx: Db, name: string, paymentId: string, currency: string, price: bigint, proof: SettlementProof): Promise<{ available: bigint; take: ProofCredit[] }> {
  const parts = partsIn(proof, currency);
  const refs = [...new Set(parts.map((p) => p.ref))].sort();
  for (const ref of refs) await tx.execute(sql`select pg_advisory_xact_lock(${PROOF_LOCK}::int4, hashtext(${ref}))`);
  const taken = refs.length === 0 ? new Map<string, bigint>() : await takenElsewhere(tx, name, paymentId, currency, refs);
  const left = new Map<string, bigint>();
  for (const p of parts) left.set(p.ref, (left.get(p.ref) ?? 0n) + p.minor);
  let available = 0n;
  for (const ref of refs) {
    const rest = (left.get(ref) ?? 0n) - (taken.get(ref) ?? 0n);
    left.set(ref, rest > 0n ? rest : 0n);
    available += rest > 0n ? rest : 0n;
  }
  if (available < price) return { available, take: [] };
  const take: ProofCredit[] = [];
  let due = price;
  for (const ref of refs) {
    const minor = (left.get(ref) ?? 0n) < due ? (left.get(ref) ?? 0n) : due;
    if (minor > 0n) take.push({ ref, minor });
    due -= minor;
  }
  return { available, take };
}

/** Records the credits of one settled payment. A second run writes nothing. */
export async function recordCredits(tx: Db, name: string, paymentId: string, currency: string, take: ProofCredit[]): Promise<void> {
  if (take.length === 0) return;
  await tx
    .insert(credits)
    .values(take.map((c) => ({ driver: name, ref: c.ref, paymentId, amount: c.minor, currency })))
    .onConflictDoNothing();
}
