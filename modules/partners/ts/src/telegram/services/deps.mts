// What the bot commands of `partners` read: the services, and the app user behind a Telegram user.
import { type Actor, CONFIG, type Container } from '@launchwrighthq/kernel';
import { TELEGRAM_USERS } from '@launchwrighthq/telegram';
import type { PartnersConfig } from '../../config.mts';
import type { AccountResolver } from '../../services/accounts.mts';
import type { PartnerService } from '../../services/partners.mts';
import type { PartnerSignIn } from '../../services/sign-in.mts';
import { PARTNER_ACCOUNTS, PARTNER_SIGN_IN, PARTNERS } from '../../tokens.mts';

export interface BotDeps {
  partners: () => PartnerService;
  signIn: () => PartnerSignIn;
  accounts: () => AccountResolver;
  /** The app user of a Telegram user of a bot, or null. */
  userOf: (tenantId: string, botId: number, tgUserId: number) => Promise<string | null>;
  /** The app user behind a Telegram username that wrote to the bot, or null. */
  handle: (tenantId: string, botId: number, username: string) => Promise<string | null>;
  /** The actor of an operator command: the app user, else `telegram:<id>`. */
  operator: (tenantId: string, botId: number, tgUserId: number | undefined) => Promise<Actor>;
  /** The host of the partner console (config `partners.host`), or undefined. */
  consoleHost: () => string | undefined;
}

/** The deps of a booted app. The Telegram identity of `auth` comes first, then the link of the bot user. */
export function botDeps(app: Container): BotDeps {
  const userOf = async (tenantId: string, botId: number, tgUserId: number): Promise<string | null> => {
    const byIdentity = await app.get(PARTNER_ACCOUNTS).telegramUser(tenantId, tgUserId);
    if (byIdentity !== null) return byIdentity;
    return app.has(TELEGRAM_USERS) ? ((await app.get(TELEGRAM_USERS).get(botId, tgUserId))?.userId ?? null) : null;
  };
  return {
    partners: () => app.get(PARTNERS),
    signIn: () => app.get(PARTNER_SIGN_IN),
    accounts: () => app.get(PARTNER_ACCOUNTS),
    userOf,
    async handle(tenantId, botId, username) {
      const found = app.has(TELEGRAM_USERS) ? await app.get(TELEGRAM_USERS).byUsername(botId, username) : undefined;
      return found === undefined ? null : userOf(tenantId, botId, found.tgUserId);
    },
    consoleHost: () => app.get(CONFIG).section<PartnersConfig>('partners').host,
    async operator(tenantId, botId, tgUserId) {
      const userId = tgUserId === undefined ? null : await userOf(tenantId, botId, tgUserId);
      return { userId: userId ?? `telegram:${tgUserId ?? 'unknown'}`, tenantId, via: 'system' };
    },
  };
}
