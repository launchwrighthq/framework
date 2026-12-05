// The duties of a bot that the registry adds or adopts at run time: its webhook, its command menu
// and its profile. Without them a new bot gets no update until an operator runs a command.
import { LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { BotRef } from '../../engine/services/context.mts';
import type { SyncResult } from '../../menu/services/menu-sync.mts';
import type { BotProfile } from '../../menu/services/profile-sync.mts';

export interface BotSyncDeps {
  /** Sets the webhook of a bot. Absent: a webhook bot gets no webhook (no `telegram.webhook.baseUrl`). */
  setWebhook?: (bot: BotRef) => Promise<{ url: string }>;
  syncMenu: (bot: BotRef) => Promise<SyncResult[]>;
  syncProfile: (bot: BotRef, profile: BotProfile) => Promise<SyncResult[]>;
  /** The profile of a bot, or undefined for none. */
  profileOf: (bot: BotRef) => BotProfile | undefined;
  log?: Logger;
}

export interface BotSyncResult {
  webhook?: string;
  menu: SyncResult[];
  profile: SyncResult[];
}

/** Runs the duties of one bot in order: webhook, menu, profile. A failed duty throws `telegram.bots.sync`. */
export class BotSync {
  constructor(private readonly deps: BotSyncDeps) {}

  async sync(bot: BotRef): Promise<BotSyncResult> {
    const out: BotSyncResult = { menu: [], profile: [] };
    try {
      if (bot.transport === 'webhook') {
        if (this.deps.setWebhook) out.webhook = (await this.deps.setWebhook(bot)).url;
        else this.deps.log?.warn('telegram.bots.no_webhook', { bot: bot.name, botId: bot.id, key: 'telegram.webhook.baseUrl' });
      }
      out.menu = await this.deps.syncMenu(bot);
      const profile = this.deps.profileOf(bot);
      if (profile) out.profile = await this.deps.syncProfile(bot, profile);
    } catch (cause) {
      throw new LaunchwrightError('telegram.bots.sync', `Bot "${bot.name}" (${bot.id}) is saved, but its webhook, menu or profile failed: ${messageOf(cause)}`, {
        cause,
        context: { bot: bot.name, botId: bot.id },
      });
    }
    this.deps.log?.info('telegram.bots.synced', { bot: bot.name, botId: bot.id, webhook: out.webhook !== undefined });
    return out;
  }
}
