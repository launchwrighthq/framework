import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, isNull, or } from 'drizzle-orm';
import { type PaymentRow, writeClaims } from '../schema.mts';
import type { Money } from './money.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import { uncertainWrite } from './payment-rules.mts';

/** Claim a direct refund or cancellation before leaving the database for the provider call. */
export async function claimedWrite<T>(
  base: PaymentLookups,
  before: PaymentRow,
  claim: { kind: 'refund' | 'cancel'; operationId: string; amount?: bigint },
  write: () => Promise<T>,
): Promise<T> {
  await base.checkDirect(before.driver);
  await base.deps.db.transaction(async (tx) => {
    const locked = await base.lockPayment(tx, before.id);
    if (!locked || locked.state !== before.state || locked.refunded !== before.refunded) {
      throw new LaunchwrightError('payments.write.changed', 'The payment changed before the operation could start.');
    }
    // A refund webhook can arrive before the write returns its provider reference.
    const [row] = await tx.insert(writeClaims).values({
      ...claim, paymentId: before.id, reference: claim.kind === 'refund' ? claim.operationId : null,
    }).onConflictDoNothing().returning();
    if (!row) throw new LaunchwrightError('payments.write.pending', 'An earlier operation on this payment needs confirmation.');
  });
  try {
    return await write();
  } catch (cause) {
    if (cause instanceof LaunchwrightError && !uncertainWrite(cause)) {
      await base.deps.db.delete(writeClaims).where(eq(writeClaims.operationId, claim.operationId));
      throw cause;
    }
    throw new LaunchwrightError('payments.write.uncertain', 'The provider result is unknown. Check the original operation before retrying.', { cause });
  }
}

export async function finishRefund(tx: Db, paymentId: string, refund: { ref: string; amount: Money }): Promise<void> {
  await tx.delete(writeClaims).where(and(
    eq(writeClaims.paymentId, paymentId),
    eq(writeClaims.kind, 'refund'),
    eq(writeClaims.amount, refund.amount.minor),
    or(isNull(writeClaims.reference), eq(writeClaims.reference, refund.ref)),
  ));
}
