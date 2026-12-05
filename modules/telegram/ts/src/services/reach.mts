// The reach probe: for the bot users whose write access is
// unknown, `sendChatAction` (typing) through the sender and its rate gate. An answer means the bot
// may write; a 403 means the user blocked the bot. Nothing shows in the chat for long.
import type { Clock, Logger } from '@launchwrighthq/kernel';
import type { BotApi } from '../engine/services/api.mts';
import type { BotRef } from '../engine/services/context.mts';
import { TelegramApiError } from '../engine/services/errors.mts';
import type { Sender } from '../engine/services/sender.mts';
import type { BotUserStore } from './users.mts';

export interface ReachProbeDeps {
  bots: () => Promise<BotRef[]>;
  api: (botId: number) => Promise<BotApi>;
  sender: Sender;
  users: () => BotUserStore;
  clock: Pick<Clock, 'date'>;
  /** The most users that one pass probes per bot. */
  batch: number;
  log?: Logger;
}

export interface ReachSummary {
  probed: number;
  reachable: number;
  blocked: number;
  failed: number;
}

export class ReachProbe {
  constructor(private readonly deps: ReachProbeDeps) {}

  /** One pass over every bot: at most `batch` users of each whose write access is unknown. */
  async run(signal?: AbortSignal): Promise<ReachSummary> {
    const summary: ReachSummary = { probed: 0, reachable: 0, blocked: 0, failed: 0 };
    for (const bot of await this.deps.bots()) {
      if (signal?.aborted) break;
      const users = await this.deps.users().unknownReach(bot.id, null, this.deps.batch);
      if (users.length === 0) continue;
      const api = await this.deps.api(bot.id);
      for (const user of users) {
        if (signal?.aborted) break;
        summary.probed += 1;
        try {
          await this.deps.sender.send(api, 'sendChatAction', { chat_id: user.chatId, action: 'typing' }, { pause: 'bot', ...(signal ? { signal } : {}) });
          await this.deps.users().allowWrite(bot.id, user.tgUserId, 'probe', this.deps.clock.date());
          summary.reachable += 1;
        } catch (error) {
          if (error instanceof TelegramApiError && (error.reason === 'blocked' || error.reason === 'forbidden')) {
            await this.deps.users().setBlocked(bot.id, user.tgUserId, this.deps.clock.date());
            summary.blocked += 1;
            continue;
          }
          summary.failed += 1;
          this.deps.log?.warn('telegram.reach.failed', { botId: bot.id, tgUserId: user.tgUserId, code: error instanceof TelegramApiError ? error.code : 'error' });
        }
      }
    }
    return summary;
  }
}
