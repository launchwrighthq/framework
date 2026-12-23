// The state machine of a claim. Only these moves exist:
//   pending   -> confirmed (a qualifier, or the confirm of a partner link), rejected (an operator)
//   confirmed -> rejected (an operator)
//   held      -> pending (an operator releases it), rejected (an operator)
//   rejected  -> none
import { HttpError } from '@launchwrighthq/http';
import type { ClaimState } from '../schema.mts';

/** The reason of a claim that an account merge rejects. */
export const MERGED_REASON = 'merged';

/** Who moves a claim: the system confirms, an operator rejects and releases. */
export type Mover = 'system' | 'operator';

const MOVES: Record<ClaimState, Partial<Record<ClaimState, Mover>>> = {
  pending: { confirmed: 'system', rejected: 'operator' },
  confirmed: { rejected: 'operator' },
  held: { pending: 'operator', rejected: 'operator' },
  rejected: {},
};

/** True when `by` may move a claim from `from` to `to`. */
export function canMove(from: ClaimState, to: ClaimState, by: Mover): boolean {
  return MOVES[from][to] === by;
}

/** Throws 409 `referrals.claim.transition` unless `by` may move a claim from `from` to `to`. */
export function assertMove(from: ClaimState, to: ClaimState, by: Mover): void {
  if (canMove(from, to, by)) return;
  throw new HttpError(409, 'referrals.claim.transition', `A claim in state ${from} cannot move to ${to} by ${by}.`, { context: { from, to, by } });
}
