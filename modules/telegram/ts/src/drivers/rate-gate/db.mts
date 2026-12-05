// Slots in the `telegram_state` table, counted in fixed windows, so every replica on one database
// shares them. One row per key holds the window and its count; one upsert takes a slot, and its row
// lock makes two parallel takes wait for each other. A pause is one more row per key. Rows expire
// after their window, and `DbStateStore.prune()` deletes them.
import type { Db } from '@launchwrighthq/db';
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { telegramState } from '../../schema.mts';
import { RATE_GATE_SPEC_VERSION, type RateGate } from './contract.mts';

export const dbRateGateConfig = z.strictObject({
  /** The key prefix of the rows in `telegram_state`. */
  prefix: z.string().default('telegram:rg:'),
});

export class DbRateGate extends BaseDriver implements RateGate {
  private readonly cfg: z.infer<typeof dbRateGateConfig>;
  private readonly now: () => number;

  constructor(
    cfg: Record<string, unknown>,
    private readonly db: () => Db,
    deps: { now?: () => number } = {},
  ) {
    const parsed = dbRateGateConfig.parse(cfg);
    super('db', RATE_GATE_SPEC_VERSION, ['shared']);
    this.cfg = parsed;
    this.now = deps.now ?? systemClock.now;
  }

  async take(key: string, limit: number, windowMs: number): Promise<number> {
    const pause = await this.paused(key);
    if (pause > 0) return pause;
    const now = this.now();
    const window = Math.floor(now / windowMs);
    const W = sql`${window}::int8`;
    const exp = sql`${new Date((window + 2) * windowMs).toISOString()}::timestamptz`;
    const [row] = await this.rows<{ n: number | string }>(
      'take',
      sql`insert into ${telegramState} as s (key, value, expires_at, uses)
        values (${`${this.cfg.prefix}slot:${key}`}, jsonb_build_object('w', ${W}, 'n', 1), ${exp}, null)
        on conflict (key) do update set
          value = jsonb_build_object('w', ${W}, 'n', case when (s.value->>'w')::int8 = ${W} then (s.value->>'n')::int8 + 1 else 1 end),
          expires_at = ${exp}
        returning (value->>'n')::int8 as n`,
    );
    if (row === undefined) throw new LaunchwrightError('telegram.rate-gate.db', 'The rate gate upsert returned no row.', { context: { op: 'take' } });
    return Number(row.n) <= limit ? 0 : Math.max(1, (window + 1) * windowMs - now);
  }

  async paused(key: string): Promise<number> {
    const [row] = await this.rows<{ u: number | string }>('paused', sql`select (value->>'u')::int8 as u from ${telegramState} where key = ${this.pauseKey(key)}`);
    return row === undefined ? 0 : Math.max(0, Number(row.u) - this.now());
  }

  async pause(key: string, untilMs: number): Promise<void> {
    const U = sql`${untilMs}::int8`;
    const exp = sql`${new Date(untilMs + 1000).toISOString()}::timestamptz`;
    await this.rows(
      'pause',
      sql`insert into ${telegramState} as s (key, value, expires_at, uses)
        values (${this.pauseKey(key)}, jsonb_build_object('u', ${U}), ${exp}, null)
        on conflict (key) do update set
          value = jsonb_build_object('u', greatest((s.value->>'u')::int8, ${U})),
          expires_at = greatest(s.expires_at, ${exp})
        returning key`,
    );
  }

  private pauseKey(key: string): string {
    return `${this.cfg.prefix}pause:${key}`;
  }

  private async rows<T>(op: string, query: SQL): Promise<T[]> {
    try {
      return ((await this.db().execute(query)) as unknown as { rows: T[] }).rows;
    } catch (cause) {
      throw new LaunchwrightError('telegram.rate-gate.db', `The database rate gate failed on ${op}.`, { cause, context: { op } });
    }
  }
}
