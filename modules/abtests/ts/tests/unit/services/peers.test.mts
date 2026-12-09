// The local interface of the optional peer `modals` of abtests. The typecheck assigns the real
// modals module to it, so a modals change that breaks abtests fails the gate.
import type { ProofCheck } from '@launchwrighthq/modals';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ModalsPeer, PeerProofCheck } from '../../../src/services/peers.mts';

describe('the optional peer interface of abtests', () => {
  it('matches the real modals module with ModalsPeer', async () => {
    const modals: ModalsPeer = await import('@launchwrighthq/modals');
    expectTypeOf<PeerProofCheck>().toEqualTypeOf<ProofCheck>();
    expect(typeof modals.MODALS_PROOF_CHECK.name).toBe('string');
  });
});
