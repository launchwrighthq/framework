// Tokens in a store of the `secrets` module, one key per bot: `TELEGRAM_BOT_TOKEN_<NAME>` by default.
// It writes when the store driver has the `write` capability (AWS, Infisical, fake).
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { SecretsManager } from '@launchwrighthq/secrets';
import { type TokenVault, VAULT_SPEC_VERSION, type VaultBot } from './contract.mts';

export const secretsVaultConfig = z.object({
  /** The store driver of the `secrets` module. Default: its default driver. */
  store: z.string().min(1).optional(),
  /** The key of a bot. `{name}` is the bot name in upper case, `{id}` the bot id. */
  key: z.string().min(1).default('TELEGRAM_BOT_TOKEN_{name}'),
});

export class SecretsTokenVault extends BaseDriver implements TokenVault {
  private readonly cfg: z.infer<typeof secretsVaultConfig>;

  constructor(
    cfg: Record<string, unknown>,
    private readonly secrets: () => SecretsManager,
  ) {
    const parsed = secretsVaultConfig.parse(cfg);
    super('secrets', VAULT_SPEC_VERSION, ['write']);
    this.cfg = parsed;
  }

  private keyOf(bot: VaultBot): string {
    return this.cfg.key.replaceAll('{name}', bot.name.toUpperCase().replace(/[^A-Z0-9]/g, '_')).replaceAll('{id}', String(bot.id));
  }

  private store_() {
    return this.secrets().driver(this.cfg.store);
  }

  async get(bot: VaultBot): Promise<string | undefined> {
    const value = await this.store_().get(this.keyOf(bot));
    return value === undefined || value === '' ? undefined : value;
  }

  async store(bot: VaultBot, token: string): Promise<void> {
    const driver = this.store_();
    if (!driver.supports('write') || !driver.set) {
      throw new LaunchwrightError('telegram.vault.read_only', `Secrets store "${driver.name}" cannot write, so it cannot keep the token of bot "${bot.name}".`, {
        context: { bot: bot.name },
      });
    }
    await driver.set(this.keyOf(bot), token);
  }

  async remove(bot: VaultBot): Promise<void> {
    await this.store(bot, '');
  }
}
