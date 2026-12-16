// The sync of managed bots: one pass reads `getMe` of every active managed bot and writes its
// username, its first name and the read time to `telegram_bots`, then gives the names to the
// `synced` hook of the owner of its active lease. A pass runs under a leader lock, so with two
// replicas one of them reads.
import type { Db } from '@launchwrighthq/db';
import { type Clock, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { LeaderLock } from '@launchwrighthq/queue';
import { and, asc, eq } from 'drizzle-orm';
import { TelegramApiError } from '../../engine/services/errors.mts';
import { scrubSecrets } from '../../services/log-scrub.mts';
import { bots } from '../../schema.mts';
import type { LeaseStore } from './leases.mts';
import type { ManagedBotRegistry } from './managed-hooks.mts';
import type { BotRegistry } from './registry.mts';

export interface ManagedSyncDeps {
  db: () => Db;
  registry: BotRegistry;
  /** The leader lock of one pass (`telegram.managed_sync`). */
  lock: () => Pick<LeaderLock, 'acquire' | 'release'>;
  /** The owner hooks and the leases: a bot with an active lease tells its owner the names read. */
  owners?: { hooks: ManagedBotRegistry; leases: Pick<LeaseStore, 'activeOf'> };
  clock?: Pick<Clock, 'date'>;
  log?: Logger;
}

/** `ran` is false when another replica held the lock: this one read nothing. */
export interface ManagedSyncSummary {
  ran: boolean;
  read: number;
  failed: number;
}

export class ManagedBotSync {
  constructor(private readonly deps: ManagedSyncDeps) {}

  async run(): Promise<ManagedSyncSummary> {
    const lock = this.deps.lock();
    if (!(await lock.acquire())) return { ran: false, read: 0, failed: 0 };
    try {
      return { ran: true, ...(await this.pass()) };
    } finally {
      await lock.release();
    }
  }

  /** One read per bot. A refused token or any other failure is logged, and the pass goes on. */
  private async pass(): Promise<{ read: number; failed: number }> {
    const rows = await this.deps
      .db()
      .select({ botId: bots.botId })
      .from(bots)
      .where(and(eq(bots.kind, 'managed'), eq(bots.active, true)))
      .orderBy(asc(bots.botId));
    let read = 0;
    let failed = 0;
    for (const { botId } of rows) {
      try {
        const me = await (await this.deps.registry.api(botId)).getMe();
        await this.deps
          .db()
          .update(bots)
          .set({ username: me.username ?? null, firstName: me.first_name ?? null, syncedAt: (this.deps.clock ?? systemClock).date() })
          .where(eq(bots.botId, botId));
        this.deps.registry.forget(botId);
        await this.tellOwner(botId, { username: me.username ?? null, firstName: me.first_name ?? null });
        read += 1;
      } catch (error) {
        if (error instanceof TelegramApiError && error.reason === 'unauthorized') this.deps.registry.forget(botId);
        this.deps.log?.warn('telegram.managed.sync_failed', { botId, error: scrubSecrets(messageOf(error)) });
        failed += 1;
      }
    }
    return { read, failed };
  }

  private async tellOwner(botId: number, me: { username: string | null; firstName: string | null }): Promise<void> {
    const owners = this.deps.owners;
    const lease = await owners?.leases.activeOf(botId);
    if (owners === undefined || lease === undefined) return;
    await owners.hooks.owner(lease.ownerKind)?.synced?.(lease, me);
  }
}
