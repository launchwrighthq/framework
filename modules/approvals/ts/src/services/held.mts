// The approved open requests of a `keepOpen` kind: `pending` with a reviewer. The approval records
// the reviewer with a compare-and-set, so of two reviewers that race, one wins.
import type { ScopedQuery } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { eq, isNotNull, isNull } from 'drizzle-orm';
import { requests } from '../schema.mts';
import type { ApprovalRequest } from './types.mts';

type Row = typeof requests.$inferSelect;
type Table = ScopedQuery<typeof requests>;

/** True for an approved request that its kind keeps open. */
export const isHeld = (r: Pick<ApprovalRequest, 'state' | 'reviewedBy'>): boolean => r.state === 'pending' && r.reviewedBy !== null;

/** The refusal of a second approval of an approved open request. */
export function heldError(r: Pick<ApprovalRequest, 'id' | 'kind'>): LaunchwrightError {
  return new LaunchwrightError('approvals.held.conflict', `Approval request ${r.id} (kind "${r.kind}") is approved and stays open until its requester closes it or a reviewer rejects it.`, {
    context: { id: r.id, kind: r.kind },
  });
}

/** The refusal of a review by someone who saw another reviewer on the request, or none. */
export function changedReviewer(r: Pick<ApprovalRequest, 'id' | 'kind' | 'state' | 'reviewedBy'>): LaunchwrightError {
  if (isHeld(r)) return heldError(r);
  return new LaunchwrightError('approvals.transition.conflict', `The reviewer of approval request ${r.id} changed. Load the request again.`, { context: { id: r.id, state: r.state } });
}

/** The refusal of a rejection that could not take back what the approval did. */
export function keptError(r: Pick<ApprovalRequest, 'id' | 'kind'>): LaunchwrightError {
  return new LaunchwrightError('approvals.reject.capability', `Approval request ${r.id} is approved, and kind "${r.kind}" has no reject() that takes the approval back.`, {
    context: { id: r.id, kind: r.kind },
  });
}

/** Records the approval of a pending request that nobody approved yet. The state stays `pending`. */
export async function holdRow(table: Table, id: string, changes: Partial<typeof requests.$inferInsert>): Promise<Row> {
  const [row] = await table.update(changes, eq(requests.id, id), eq(requests.state, 'pending'), isNull(requests.reviewedBy));
  if (row) return row;
  const found = await table.first(eq(requests.id, id));
  throw new LaunchwrightError('approvals.transition.conflict', `Approval request ${id} is "${found?.state ?? 'gone'}" or approved already. Another change came first.`, {
    context: { id, state: found?.state ?? null },
  });
}

/** The approved open request of a kind and subject, or undefined. */
export async function heldRow(table: Table, kind: string, subject: string): Promise<Row | undefined> {
  return table.first(eq(requests.kind, kind), eq(requests.subject, subject), eq(requests.state, 'pending'), isNotNull(requests.reviewedBy));
}
