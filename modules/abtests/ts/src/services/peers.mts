// The optional peer `modals` of abtests. It loads through `optionalPeer` with a literal specifier
// of `peer-imports.mjs`, and the interface lists only the members that abtests reads, so a project without `modals`
// type-checks the abtests sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import { importModals } from './peer-imports.mjs';

const MODALS_PEER = '@launchwrighthq/modals';

/** `ProofCheck` of `modals`: true when `proof` is a signed proof of group `variant` of test `abtest` for the subject. */
export type PeerProofCheck = (q: { tenantId: string; abtest: string; subjectId: string; variant: string; proof: string }) => boolean | Promise<boolean>;

/** The members of `@launchwrighthq/modals` that abtests reads. */
export interface ModalsPeer {
  readonly MODALS_PROOF_CHECK: Token<PeerProofCheck>;
}

/** `@launchwrighthq/modals`, or undefined when it is not installed. */
export function modalsPeer(): Promise<ModalsPeer | undefined> {
  return optionalPeer<ModalsPeer>(MODALS_PEER, importModals);
}
