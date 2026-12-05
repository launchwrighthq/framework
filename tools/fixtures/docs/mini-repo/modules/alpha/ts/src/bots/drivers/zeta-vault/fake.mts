import { FakeStateVault } from '../../services/fake-state.mts';

// The test vault: tokens in memory, by id.
export class FakeTokenVault extends FakeStateVault {
  constructor() {
    super('zeta-vault');
  }
}
