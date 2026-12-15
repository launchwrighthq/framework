// The bots other than the brand bot whose Mini App may sign in through `telegram-initdata`. The
// method checks their `initData` by Telegram's Ed25519 signature (no bot token), and only for a bot
// id that a resolver allows for the tenant of the request. A resolver reads shared state, such as
// the database, on each call, so every replica gives the same answer.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface InitDataBotResolver {
  /** The name of the resolver, such as `telegram.managed`. One resolver per name. */
  name: string;
  /** True when bot `botId` serves tenant `tenantId` now. */
  allows(tenantId: string, botId: number): Promise<boolean>;
}

/** The resolvers of the app. A second resolver of one name throws `auth.initdata_bots.duplicate`. */
export class InitDataBotRegistry {
  private readonly resolvers = new Map<string, InitDataBotResolver>();

  register(resolver: InitDataBotResolver): this {
    if (this.resolvers.has(resolver.name)) {
      throw new LaunchwrightError('auth.initdata_bots.duplicate', `An initData bot resolver named "${resolver.name}" is registered already.`, {
        context: { name: resolver.name },
      });
    }
    this.resolvers.set(resolver.name, resolver);
    return this;
  }

  /** True when a resolver allows bot `botId` for tenant `tenantId`. False with no resolver. */
  async allows(tenantId: string, botId: number): Promise<boolean> {
    for (const resolver of this.resolvers.values()) if (await resolver.allows(tenantId, botId)) return true;
    return false;
  }

  /** The names of the registered resolvers. */
  names(): string[] {
    return [...this.resolvers.keys()];
  }
}
