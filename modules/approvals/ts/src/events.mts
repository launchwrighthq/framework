// The events of `approvals`. `ApprovalService` emits each one through the kernel event bus after
// the change commits. With the `queue` outbox, the relay delivers it. contracts/events/approvals.json
// lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { ApprovalState } from './services/types.mts';

export interface RequestChangedPayload {
  requestId: string;
  tenantId: string;
  kind: string;
  state: ApprovalState;
  requestedBy: string;
  /** The reviewer of an approve or a reject. Null for a new or a cancelled request. */
  reviewedBy: string | null;
}

export const requestCreated = defineEvent<RequestChangedPayload>('approvals.request_created');
/** The request is `approved`, and the `apply` of its kind committed with it. */
export const requestApproved = defineEvent<RequestChangedPayload>('approvals.request_approved');
export const requestRejected = defineEvent<RequestChangedPayload>('approvals.request_rejected');
export const requestCancelled = defineEvent<RequestChangedPayload>('approvals.request_cancelled');
