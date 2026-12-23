import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { safeEqual } from '@launchwrighthq/kernel/crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { type PaymentRow, refundRequests, writeClaims } from '../schema.mts';
import type { Money } from './money.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import { uncertainWrite } from './payment-rules.mts';

interface RefundOperation {
  operationId: string;
  digest: string;
}

export function refundOperation(payment: PaymentRow, amount?: bigint, reason?: string, requestId?: string): RefundOperation {
  if (requestId !== undefined && !/^[a-zA-Z0-9._:-]{1,128}$/.test(requestId)) {
    throw new LaunchwrightError('payments.refund.invalid', 'A refund needs a stable request identifier.');
  }
  const digest = sha256(JSON.stringify([payment.id, amount?.toString() ?? 'rest', reason ?? null]));
  const key = sha256(JSON.stringify([payment.tenantId, requestId ?? null, requestId ? null : digest]));
  return { operationId: `refund:${key}`, digest };
}

export async function savedRefund(db: Db, operation: RefundOperation): Promise<'pending' | 'succeeded' | undefined> {
  const [saved] = await db.select().from(refundRequests).where(eq(refundRequests.operationId, operation.operationId));
  if (!saved) return undefined;
  if (!safeEqual(saved.digest, operation.digest)) throw new LaunchwrightError('payments.refund.conflict', 'This refund request has different terms.');
  if (saved.status === 'failed') throw new LaunchwrightError('payments.refund.rejected', 'The provider declined this refund.');
  return saved.status === 'succeeded' ? 'succeeded' : 'pending';
}

/** Claim a direct refund or cancellation before leaving the database for the provider call. */
export async function claimedWrite<T>(
  base: PaymentLookups,
  before: PaymentRow,
  claim: ({ kind: 'refund'; amount: bigint } & RefundOperation) | { kind: 'cancel'; operationId: string },
  write: () => Promise<T>,
): Promise<T> {
  await base.checkDirect(before.driver);
  await base.deps.db.transaction(async (tx) => {
    const locked = await base.lockPayment(tx, before.id);
    if (!locked || locked.state !== before.state || locked.refunded !== before.refunded) {
      throw new LaunchwrightError('payments.write.changed', 'The payment changed before the operation could start.');
    }
    if (claim.kind === 'refund') {
      const [created] = await tx.insert(refundRequests).values({ paymentId: before.id, operationId: claim.operationId, digest: claim.digest })
        .onConflictDoNothing().returning();
      if (!created) throw new LaunchwrightError('payments.write.pending', 'This refund was already requested.');
    } else if (claim.operationId === `cancel:${before.id}:now`) {
      // Only a confirmed scheduled cancellation can give way to an immediate cancellation.
      await tx.update(writeClaims).set({ kind: 'scheduled' }).where(and(
        eq(writeClaims.paymentId, before.id), eq(writeClaims.kind, 'cancel'),
        eq(writeClaims.operationId, `cancel:${before.id}:end`), isNotNull(writeClaims.reference),
      ));
    }
    // A refund webhook can arrive before the write returns its provider reference.
    const [row] = await tx.insert(writeClaims).values({
      kind: claim.kind, operationId: claim.operationId, paymentId: before.id,
      ...(claim.kind === 'refund' ? { amount: claim.amount, reference: claim.operationId } : {}),
    }).onConflictDoNothing().returning();
    if (!row) throw new LaunchwrightError('payments.write.pending', 'An earlier operation on this payment needs confirmation.');
  });
  try {
    return await write();
  } catch (cause) {
    if (cause instanceof LaunchwrightError && !uncertainWrite(cause)) {
      await base.deps.db.transaction(async (tx) => {
        await tx.delete(writeClaims).where(eq(writeClaims.operationId, claim.operationId));
        if (claim.kind === 'refund') await tx.delete(refundRequests).where(eq(refundRequests.operationId, claim.operationId));
      });
      throw cause;
    }
    throw new LaunchwrightError('payments.write.uncertain', 'The provider result is unknown. Check the original operation before retrying.', { cause });
  }
}

export async function finishRefund(tx: Db, paymentId: string, refund: { ref: string; amount: Money }, status: 'succeeded' | 'failed' = 'succeeded'): Promise<boolean> {
  const [released] = await tx.delete(writeClaims).where(and(
    eq(writeClaims.paymentId, paymentId),
    eq(writeClaims.kind, 'refund'),
    eq(writeClaims.amount, refund.amount.minor),
    status === 'failed' ? eq(writeClaims.reference, refund.ref) : or(isNull(writeClaims.reference), eq(writeClaims.reference, refund.ref)),
  )).returning();
  if (released) await tx.update(refundRequests).set({ status }).where(eq(refundRequests.operationId, released.operationId));
  if (!released && status === 'failed') {
    const [active] = await tx.select().from(writeClaims).where(and(eq(writeClaims.paymentId, paymentId), eq(writeClaims.kind, 'refund')));
    if (active && (active.reference === null || active.reference === active.operationId)) {
      throw new LaunchwrightError('payments.not_settled', 'Wait for the provider refund reference.');
    }
  }
  return released !== undefined;
}
