// The `zeta-vault` driver kind: where tokens live. No driver logs a token.
import type { Driver } from '@launchwrighthq/kernel';

export const VAULT_SPEC_VERSION = '1';

/** - `write`: `store` and `remove` need it. */
export const VAULT_CAPABILITIES = ['write'] as const;

export interface TokenVault extends Driver {
  get(id: number): Promise<string | undefined>;
}
