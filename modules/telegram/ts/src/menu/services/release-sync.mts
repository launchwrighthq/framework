// The menu sync after a deploy: at boot, one replica runs `MenuSync.sync` for
// every bot once per release id. A leader lock picks the replica. A key in the session store records
// the release, so a replica that boots later skips it. The hash check of `MenuSync` still skips each
// scope whose commands did not change. Release `dev` is a local run, not a deploy, so it syncs nothing.
import { type Clock, DEV_RELEASE, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { LeaderLock } from '@launchwrighthq/queue';
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { SyncResult } from './menu-sync.mts';

/** The leader lock of the release menu sync. */
export const RELEASE_MENU_LOCK = 'telegram.menu.release';
/** How long the record of a release lives: the default of `telegram.menu.releaseTtlMs`. */
export const RECORD_TTL_MS = 365 * 24 * 3_600_000;

/** The session store key that records the menu sync of `release`. */
export function releaseMenuKey(release: string): string {
  return `menu:release:${release}`;
}

/** What one boot did: `dev` is a local release, `done` an earlier sync of the release, `busy` a lock that another replica holds. */
export type ReleaseMenuOutcome =
  | { action: 'synced'; release: string; bots: number }
  | { action: 'skipped'; release: string; reason: 'dev' | 'done' | 'busy' }
  | { action: 'failed'; release: string; error: string };

export interface ReleaseMenuDeps {
  /** The release id of section `stamp`. */
  release: string;
  lock: () => Pick<LeaderLock, 'acquire' | 'release'>;
  /** Where the record lives (the session store). Replicas must share it. */
  store: () => SessionStore;
  bots: () => Promise<BotRef[]>;
  sync: (bot: BotRef) => Promise<SyncResult[]>;
  clock: Clock;
  /** How long the record of a release lives (config `telegram.menu.releaseTtlMs`). A lost record costs one more sync, which the hashes gate. */
  recordTtlMs?: number;
  log?: Logger;
}

export class ReleaseMenuSync {
  private running: Promise<ReleaseMenuOutcome | undefined> | undefined;

  constructor(private readonly deps: ReleaseMenuDeps) {}

  /**
   * Syncs the menu of every bot when no replica did it for this release. Throws
   * `telegram.menu.release` when a bot fails; the record then stays absent, so the next boot of the
   * release tries again.
   */
  async run(): Promise<ReleaseMenuOutcome> {
    const { release } = this.deps;
    if (release === DEV_RELEASE) return { action: 'skipped', release, reason: 'dev' };
    const lock = this.deps.lock();
    if (!(await lock.acquire())) return { action: 'skipped', release, reason: 'busy' };
    try {
      const store = this.deps.store();
      const key = releaseMenuKey(release);
      if ((await store.get(key)) !== undefined) return { action: 'skipped', release, reason: 'done' };
      const bots = await this.deps.bots();
      await this.syncAll(bots);
      await store.set(key, { at: this.deps.clock.date().toISOString(), bots: bots.length }, this.deps.recordTtlMs ?? RECORD_TTL_MS);
      this.deps.log?.info('telegram.menu.release', { release, bots: bots.length });
      return { action: 'synced', release, bots: bots.length };
    } finally {
      await lock.release();
    }
  }

  private async syncAll(bots: readonly BotRef[]): Promise<void> {
    const failures: Array<{ bot: BotRef; cause: unknown }> = [];
    for (const bot of bots) {
      try {
        await this.deps.sync(bot);
      } catch (cause) {
        failures.push({ bot, cause });
      }
    }
    if (failures.length === 0) return;
    const names = failures.map((f) => f.bot.name);
    throw new LaunchwrightError('telegram.menu.release', `The menu of ${names.length} bot(s) did not sync for release ${this.deps.release}: ${names.join(', ')}.`, {
      cause: failures.length === 1 ? failures[0]?.cause : new AggregateError(failures.map((f) => f.cause)),
      context: { release: this.deps.release, bots: names },
    });
  }

  /**
   * Runs `run()` once `ready` resolves true: the boot of every module is over, so every feature is
   * in the registry. A failure becomes one error log line and the outcome `failed`.
   */
  start(ready: Promise<boolean>): void {
    this.running = ready.then(async (ok) => {
      if (!ok) return undefined;
      try {
        return await this.run();
      } catch (cause) {
        const error = messageOf(cause);
        this.deps.log?.error('telegram.menu.release_failed', { release: this.deps.release, error, code: cause instanceof LaunchwrightError ? cause.code : undefined });
        return { action: 'failed', release: this.deps.release, error };
      }
    });
  }

  /** The outcome of the run that `start` began, or undefined when none began or the app stopped first. */
  settled(): Promise<ReleaseMenuOutcome | undefined> {
    return this.running ?? Promise.resolve(undefined);
  }
}
