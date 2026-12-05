// State in the `telegram_state` table. Values survive a restart. A read ignores an expired row.
// `consume` spends one use with a single `UPDATE ... WHERE uses > 0 RETURNING`, so two taps spend
// one use; `take` reads and deletes in one statement. `prune()` deletes the expired rows (the
// provider does not schedule it; a project runs it on a cron).
import type { Db } from '@launchwrighthq/db';
import { BaseDriver, systemClock } from '@launchwrighthq/kernel';
import { and, eq, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { telegramState } from '../../schema.mts';
import { checkStateWrite, STATE_SPEC_VERSION, type StateOptions, type StateStore } from './contract.mts';

export class DbStateStore extends BaseDriver implements StateStore {
  private readonly now: () => Date;

  constructor(
    _cfg: Record<string, unknown>,
    private readonly db: () => Db,
    deps: { now?: () => Date } = {},
  ) {
    super('db', STATE_SPEC_VERSION, ['shared', 'durable']);
    this.now = deps.now ?? systemClock.date;
  }

  private live() {
    return or(isNull(telegramState.expiresAt), gt(telegramState.expiresAt, this.now()));
  }

  async set(key: string, value: unknown, opts: StateOptions = {}): Promise<void> {
    checkStateWrite(key, value, opts);
    const expiresAt = opts.ttlMs !== undefined ? new Date(this.now().getTime() + opts.ttlMs) : null;
    const uses = opts.uses ?? null;
    await this.db()
      .insert(telegramState)
      .values({ key, value, expiresAt, uses })
      .onConflictDoUpdate({ target: telegramState.key, set: { value, expiresAt, uses } });
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const [row] = await this.db().select({ value: telegramState.value }).from(telegramState).where(and(eq(telegramState.key, key), this.live()));
    return row ? (row.value as T) : undefined;
  }

  async take<T = unknown>(key: string): Promise<T | undefined> {
    const [row] = await this.db().delete(telegramState).where(and(eq(telegramState.key, key), this.live())).returning({ value: telegramState.value });
    return row ? (row.value as T) : undefined;
  }

  async consume(key: string): Promise<boolean> {
    const [row] = await this.db()
      .update(telegramState)
      .set({ uses: sql`${telegramState.uses} - 1` })
      .where(and(eq(telegramState.key, key), this.live(), or(isNull(telegramState.uses), gt(telegramState.uses, 0))))
      .returning({ uses: telegramState.uses });
    if (!row) return false;
    if (row.uses !== null && row.uses <= 0) await this.db().delete(telegramState).where(eq(telegramState.key, key));
    return true;
  }

  async delete(key: string): Promise<void> {
    await this.db().delete(telegramState).where(eq(telegramState.key, key));
  }

  async prune(): Promise<number> {
    const rows = await this.db().delete(telegramState).where(and(isNotNull(telegramState.expiresAt), lte(telegramState.expiresAt, this.now()))).returning({ key: telegramState.key });
    return rows.length;
  }
}
