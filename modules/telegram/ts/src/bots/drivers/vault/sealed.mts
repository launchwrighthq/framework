// Tokens sealed in `telegram_bots.token_sealed` with the sealed box of the `secrets` module
// (AES-256-GCM). The AAD binds a sealed token to its bot id, so a value copied to another row does
// not open. It suits managed bots: the manager adopts them at run time.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import type { SealedBox } from '@launchwrighthq/secrets';
import { and, eq } from 'drizzle-orm';
import { botIdOfToken } from '../../../engine/services/api.mts';
import { bots } from '../../../schema.mts';
import { type TokenVault, VAULT_SPEC_VERSION, type VaultBot } from './contract.mts';

/** The AAD of a sealed token. */
export function tokenAad(botId: number): string {
  return `telegram.bots.token:${botId}`;
}

export class SealedTokenVault extends BaseDriver implements TokenVault {
  constructor(
    private readonly db: () => Db,
    private readonly box: () => SealedBox,
    private readonly clock: Pick<Clock, 'date'> = systemClock,
  ) {
    super('sealed', VAULT_SPEC_VERSION, ['write']);
  }

  async get(bot: VaultBot): Promise<string | undefined> {
    const [row] = await this.db().select({ sealed: bots.tokenSealed }).from(bots).where(eq(bots.botId, bot.id));
    if (!row?.sealed) return undefined;
    return this.box().open(row.sealed, tokenAad(bot.id));
  }

  /** Seals the token into the bot's row. The row must exist (the registry writes it first). */
  async store(bot: VaultBot, token: string): Promise<void> {
    const rows = await this.db()
      .update(bots)
      .set({ tokenSealed: this.box().seal(token, tokenAad(bot.id)), tokenRotatedAt: this.clock.date() })
      .where(eq(bots.botId, bot.id))
      .returning({ id: bots.id });
    if (rows.length === 0) {
      throw new LaunchwrightError('telegram.vault.no_row', `Bot ${bot.id} ("${bot.name}") has no telegram_bots row to hold its token.`, { context: { bot: bot.name } });
    }
  }

  /**
   * Swaps the token of a bot from `from` to `to`, only while the row holds `from`. False when it
   * holds another token or none, so of two replicas that rotate one token, one wins. A process that
   * cached the client calls `BotRegistry.forget`; another replica reads the new token after a 401.
   * Throws `telegram.bots.token` for a `to` of another bot.
   */
  async replace(bot: VaultBot & { tenantId?: string }, from: string, to: string): Promise<boolean> {
    if (botIdOfToken(to) !== bot.id) {
      throw new LaunchwrightError('telegram.bots.token', `The new token of bot "${bot.name}" belongs to another bot id.`, { context: { bot: bot.name } });
    }
    const row = and(eq(bots.botId, bot.id), eq(bots.tenantId, bot.tenantId ?? DEFAULT_TENANT_ID));
    const [held] = await this.db().select({ sealed: bots.tokenSealed }).from(bots).where(row);
    if (!held?.sealed || !safeEqual(this.box().open(held.sealed, tokenAad(bot.id)), from)) return false;
    const moved = await this.db()
      .update(bots)
      .set({ tokenSealed: this.box().seal(to, tokenAad(bot.id)), tokenRotatedAt: this.clock.date() })
      .where(and(row, eq(bots.tokenSealed, held.sealed)))
      .returning({ id: bots.id });
    return moved.length > 0;
  }

  async remove(bot: VaultBot): Promise<void> {
    await this.db().update(bots).set({ tokenSealed: null }).where(eq(bots.botId, bot.id));
  }
}
