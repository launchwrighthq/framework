// The test vault: tokens in memory, by bot id.
import { BaseDriver } from '@launchwrighthq/kernel';
import { type TokenVault, VAULT_SPEC_VERSION, type VaultBot } from './contract.mts';

export class FakeTokenVault extends BaseDriver implements TokenVault {
  readonly tokens = new Map<number, string>();
  /** The number of `get` calls, to test the token cache. */
  reads = 0;

  constructor(initial: Record<number, string> = {}) {
    super('fake', VAULT_SPEC_VERSION, ['write']);
    for (const [id, token] of Object.entries(initial)) this.tokens.set(Number(id), token);
  }

  async get(bot: VaultBot): Promise<string | undefined> {
    this.reads += 1;
    return this.tokens.get(bot.id);
  }

  async store(bot: VaultBot, token: string): Promise<void> {
    this.tokens.set(bot.id, token);
  }

  async remove(bot: VaultBot): Promise<void> {
    this.tokens.delete(bot.id);
  }
}
