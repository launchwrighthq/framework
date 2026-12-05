// The `vault` driver kind: where bot tokens live. No driver logs a token, and no error holds one.
import type { Driver } from '@launchwrighthq/kernel';

export const VAULT_SPEC_VERSION = '1';

/** - `write`: `store` and `remove` (a managed bot adopted at run time needs it). */
export const VAULT_CAPABILITIES = ['write'] as const;

/** The bot a token belongs to. */
export interface VaultBot {
  id: number;
  name: string;
}

export interface TokenVault extends Driver {
  /** The token of a bot, or undefined when the vault has none. */
  get(bot: VaultBot): Promise<string | undefined>;
  /** Capability `write`. */
  store?(bot: VaultBot, token: string): Promise<void>;
  /** Capability `write`. */
  remove?(bot: VaultBot): Promise<void>;
}
