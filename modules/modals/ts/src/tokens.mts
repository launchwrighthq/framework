import { token } from '@launchwrighthq/kernel';
import type { ModalEvents, ProofCheck } from './services/events.mts';

/** The show records: `recordShown`, `recordClosed`, `totals`, `ofUser`, `prune`. */
export const MODAL_EVENTS = token<ModalEvents>('modals.events');

/**
 * The check of a signed A/B group proof. `abtests` binds it. Without it, the record route keeps no
 * group: `variant` stays null.
 */
export const MODALS_PROOF_CHECK = token<ProofCheck>('modals.proof-check');
