// Sessions in the `telegram_sessions` table. They survive a restart. A read ignores an expired row;
// `prune()` deletes the expired rows (the provider does not schedule it; a project runs it on a cron).
import type { Db } from '@launchwrighthq/db';
import { BaseDriver, systemClock } from '@launchwrighthq/kernel';
import { and, eq, gt, lte } from 'drizzle-orm';
import { sessions } from '../../schema.mts';
import { checkSessionWrite, SESSION_SPEC_VERSION, type SessionStore } from './contract.mts';

export class DbSessionStore extends BaseDriver implements SessionStore {
  private readonly now: () => Date;

  constructor(
    _cfg: Record<string, unknown>,
    private readonly db: () => Db,
    deps: { now?: () => Date } = {},
  ) {
    super('db', SESSION_SPEC_VERSION, ['shared', 'durable']);
    this.now = deps.now ?? systemClock.date;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const [row] = await this.db()
      .select({ value: sessions.value })
      .from(sessions)
      .where(and(eq(sessions.key, key), gt(sessions.expiresAt, this.now())));
    return row ? (row.value as T) : undefined;
  }

  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    checkSessionWrite(key, value, ttlMs);
    const expiresAt = new Date(this.now().getTime() + ttlMs);
    await this.db()
      .insert(sessions)
      .values({ key, value, expiresAt })
      .onConflictDoUpdate({ target: sessions.key, set: { value, expiresAt, updatedAt: this.now() } });
  }

  async delete(key: string): Promise<void> {
    await this.db().delete(sessions).where(eq(sessions.key, key));
  }

  /** Deletes the expired rows. Returns the count. */
  async prune(): Promise<number> {
    const rows = await this.db().delete(sessions).where(lte(sessions.expiresAt, this.now())).returning({ key: sessions.key });
    return rows.length;
  }
}
