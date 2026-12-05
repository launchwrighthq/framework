// Tokens from config `telegram.bots.<name>.token` (which the project fills from its env). Read only.
import { BaseDriver } from '@launchwrighthq/kernel';
import { type TokenVault, VAULT_SPEC_VERSION, type VaultBot } from './contract.mts';

export class ConfigTokenVault extends BaseDriver implements TokenVault {
  constructor(private readonly tokens: Readonly<Record<string, string | undefined>>) {
    super('config', VAULT_SPEC_VERSION, []);
  }

  async get(bot: VaultBot): Promise<string | undefined> {
    return this.tokens[bot.name];
  }
}
