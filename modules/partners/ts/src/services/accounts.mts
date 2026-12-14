// The account behind what an operator or a member typed: a user id, an email, a numeric Telegram
// id, or a Telegram username that a caller can look up. Being known is the check: an account that
// this database never saw is refused, and nothing is written for it.
import { identities, users } from '@launchwrighthq/auth';
import type { Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import { partnerError } from './errors.mts';

/** A known, active account. */
export interface ResolvedAccount {
  userId: string;
  /** How an operator recognises the account: the display name, else the email, else what was typed. */
  label: string;
}

/** Gives the user id behind a Telegram username, or null. The bot commands pass one. */
export type HandleLookup = (handle: string) => Promise<string | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TELEGRAM_ID = /^[1-9][0-9]{0,19}$/;
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

/** The Telegram username of `@name`, `t.me/name` or `https://t.me/name/...`, or null. */
export function telegramHandle(input: string): string | null {
  const rest = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^(www\.)?(t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '');
  const name = rest.split(/[/?#]/)[0] ?? '';
  return USERNAME.test(name) ? name : null;
}

export class AccountResolver {
  constructor(private readonly db: Db) {}

  /**
   * The active account that `input` names in `tenantId`. A text of no known form throws 400
   * `partners.account.invalid`; an unknown or blocked account throws 404 `partners.account.unknown`.
   */
  async resolve(tenantId: string, input: string, opts: { handle?: HandleLookup } = {}): Promise<ResolvedAccount> {
    const typed = input.trim();
    const userId = await this.userIdOf(tenantId, typed, opts.handle);
    if (userId === null) throw partnerError(404, 'partners.account.unknown', `No account ${typed} in this app. Ask the person to sign in once, then try again.`, { account: typed });
    const [user] = await this.db
      .select({ id: users.id, status: users.status, displayName: users.displayName, email: users.email })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
      .limit(1);
    if (user === undefined || user.status !== 'active') throw partnerError(404, 'partners.account.unknown', `No active account ${typed} in this app.`, { account: typed });
    return { userId: user.id, label: user.displayName || user.email || typed };
  }

  /** The user of a Telegram identity, or null. */
  async telegramUser(tenantId: string, tgUserId: number | string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: identities.userId })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'telegram'), eq(identities.subject, String(tgUserId))))
      .limit(1);
    return row?.id ?? null;
  }

  /** The Telegram account of a user through its Telegram identity, or null. */
  async telegramIdOf(tenantId: string, userId: string): Promise<number | null> {
    const [row] = await this.db
      .select({ subject: identities.subject })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'telegram'), eq(identities.userId, userId)))
      .limit(1);
    const id = Number(row?.subject);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  private async userIdOf(tenantId: string, typed: string, handle: HandleLookup | undefined): Promise<string | null> {
    if (UUID.test(typed)) return typed.toLowerCase();
    if (EMAIL.test(typed)) {
      const [row] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, typed.toLowerCase()))).limit(1);
      return row?.id ?? null;
    }
    if (TELEGRAM_ID.test(typed)) return this.telegramUser(tenantId, typed);
    const name = telegramHandle(typed);
    if (name !== null && handle !== undefined) return handle(name);
    if (name !== null) throw partnerError(400, 'partners.account.handle', `Send the user id, the email or the numeric Telegram id of ${typed}: a username is known to the bot only.`, { account: typed });
    throw partnerError(400, 'partners.account.invalid', `"${typed}" is not a user id, an email, a Telegram id or a Telegram username.`, { account: typed });
  }
}
