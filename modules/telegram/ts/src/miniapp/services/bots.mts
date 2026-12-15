// The bots other than the brand bot whose Mini App may sign in by Telegram's Ed25519 signature of
// `initData`. With `telegram.managed.enabled`, the provider binds `MINIAPP_BOTS` to the bots of the
// active leases. The `auth` method `telegram-initdata` reads it through its optional peer, so this
// file imports only the kernel.
import { token } from '@launchwrighthq/kernel';

export interface MiniAppBotResolver {
  /** True when bot `botId` serves tenant `tenantId` now. It reads the database on each call. */
  allows(tenantId: string, botId: number): Promise<boolean>;
}

export const MINIAPP_BOTS = token<MiniAppBotResolver>('telegram.miniappBots');
