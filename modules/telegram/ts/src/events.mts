// The events of `telegram`. `DbBlockedSet` and `DbRoleProvider` emit each one through the kernel
// event bus after the change, and only when a row changed. With the `queue` outbox, the relay
// delivers it. contracts/events/telegram.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface ChatBlockedPayload {
  botId: number;
  chatId: number;
  /** The reason of the send that failed, `blocked` by default. */
  reason: string;
}

export interface ChatUnblockedPayload {
  botId: number;
  chatId: number;
}

export interface BotRolePayload {
  tenantId: string;
  tgUserId: number;
  role: string;
}

/** A send got 403 `blocked`: the chat no longer gets messages of the bot. */
export const chatBlocked = defineEvent<ChatBlockedPayload>('telegram.chat_blocked');
/** The user started the bot again. */
export const chatUnblocked = defineEvent<ChatUnblockedPayload>('telegram.chat_unblocked');
export const botRoleGranted = defineEvent<BotRolePayload & { grantedBy: number | null }>('telegram.bot_role_granted');
export const botRoleRevoked = defineEvent<BotRolePayload>('telegram.bot_role_revoked');
