// The `telegram` channel of the staff notice of a new request: a message from one config bot (the
// brand bot by default) in the private chat of the staff user. The chat is the bot user row that
// names the app user, else the row of the Telegram identity of the user.
import type { NoticeChannel, RequestNotice } from '@launchwrighthq/approvals';
import { noticeText } from '@launchwrighthq/approvals';
import { identities } from '@launchwrighthq/auth';
import type { Db } from '@launchwrighthq/db';
import type { Container } from '@launchwrighthq/kernel';
import { TELEGRAM_BOTS, TELEGRAM_SENDER } from '@launchwrighthq/telegram';
import { botUsers } from '@launchwrighthq/telegram/schema';
import { and, eq, isNull, or, sql } from 'drizzle-orm';

export interface TelegramNoticeOptions {
  /** The config name of the bot that sends. Default `brand`. */
  bot?: string;
}

/** The private chat of the app user with the bot, or null when the user has none or blocked the bot. */
async function chatOf(db: Db, botId: number, n: RequestNotice): Promise<number | null> {
  const viaIdentity = sql`${botUsers.tgUserId}::text in (select ${identities.subject} from ${identities} where ${identities.tenantId} = ${n.tenantId} and ${identities.provider} = 'telegram' and ${identities.userId} = ${n.userId})`;
  const [row] = await db
    .select({ chatId: botUsers.chatId })
    .from(botUsers)
    .where(and(eq(botUsers.botId, botId), isNull(botUsers.blockedAt), or(eq(botUsers.userId, n.userId), viaIdentity)))
    .limit(1);
  return row?.chatId ?? null;
}

/**
 * The channel `telegram` of `APPROVAL_NOTICES`. Wire it when the app runs without `notify`:
 * `app.get(APPROVAL_NOTICES).use(telegramNoticeChannel(app))`.
 */
export function telegramNoticeChannel(app: Container, opts: TelegramNoticeOptions = {}): NoticeChannel {
  const name = opts.bot ?? 'brand';
  return {
    name: 'telegram',
    async send(n, { tx }) {
      const bots = app.get(TELEGRAM_BOTS);
      const bot = await bots.byName(name);
      if (bot === undefined) return false;
      const chat = await chatOf(tx, bot.id, n);
      if (chat === null) return false;
      await app.get(TELEGRAM_SENDER).sendMessage(await bots.api(bot.id), chat, noticeText(n));
      return true;
    },
  };
}
