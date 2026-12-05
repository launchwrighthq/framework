// An offer is a pending action a bot proposes. The data lives in the state store under
// `offer:<id>`, never in the button, so a client cannot read or forge it. A tap of the fixed route
// `offer:tap` resolves the data server-side and runs the feature action the offer names.
import { randomBytes } from 'node:crypto';
import type { ButtonSpec } from './keyboard.mts';

/** The fixed callback route of every offer button. Its one argument is the offer id. */
export const OFFER_ROUTE = 'offer:tap';

/** The stored shape of an offer: the feature action a tap runs, and the data it reads. */
export interface OfferEntry {
  action: string;
  data: unknown;
}

/** The arguments of `ctx.offer`. */
export interface OfferOptions {
  /** The data a tap hands the action through `ctx.offerData`. */
  data: unknown;
  /** The feature action that a tap runs, as `<namespace>:<action>`. */
  action: string;
  /** The lifetime in ms. Omitted, the offer never expires. */
  ttlMs?: number;
  /** The taps that may claim it. Default 1. */
  uses?: number;
}

/** The state-store key of an offer id. */
export function offerKey(id: string): string {
  return `offer:${id}`;
}

/** A fresh offer id: 16 lower case hex characters. */
export function newOfferId(): string {
  return randomBytes(8).toString('hex');
}

/** A button that taps the offer with this id. The data stays in the store, not the button. */
export function offerButton(text: string, id: string): ButtonSpec {
  return { text, action: OFFER_ROUTE, args: [id] };
}
