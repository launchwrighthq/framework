// The refresh of ConfigService: the load of every override row into the cache, the LISTEN on the
// NOTIFY channel and the interval that keeps the cache fresh when a NOTIFY is lost.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { eq, ne, or } from 'drizzle-orm';
import { configOverrides } from '../schema.mts';
import type { ConfigCache, RowMap } from './cache.mts';
import type { ConfigListener, Listen } from './listener.mts';
import { type ConfigRegistry, zodMessage } from './registry.mts';
import { slot } from './scopes.mts';
import { type ConfigScope, type OverrideRow, SCOPES } from './shapes.mts';

/** What the refresh needs: the store, the registry, this machine, the cache and the timing. */
export interface ConfigSyncDeps {
  db: Db;
  registry: ConfigRegistry;
  machineId: string;
  scopes: readonly string[];
  log: Logger;
  clock: Clock;
  cache: ConfigCache;
  refreshMs: number;
  channel: string;
  listen: Listen | undefined;
}

export class ConfigSync {
  /** The key and JSON value of each invalid row that this process logged. */
  private readonly loggedInvalid = new Set<string>();
  private started = false;
  private stopped = false;
  private ticker: AbortController | undefined;
  private listener: ConfigListener | undefined;
  private connecting: Promise<void> | undefined;
  private inFlight: Promise<string[]> | undefined;
  private queued: Promise<string[]> | undefined;

  constructor(private readonly deps: ConfigSyncDeps) {}

  async start(): Promise<void> {
    await this.refresh();
    this.started = true;
    if (this.deps.refreshMs > 0) {
      this.ticker = new AbortController();
      void this.tickEvery(this.deps.refreshMs, this.ticker.signal);
    }
    await this.connectListener().catch((error: unknown) => {
      this.deps.log.warn('config: LISTEN failed, the interval refresh goes on', { channel: this.deps.channel, error: messageOf(error) });
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.ticker?.abort();
    this.ticker = undefined;
    await this.connecting?.catch((error: unknown) => {
      this.deps.log.warn('config: LISTEN failed during stop', { channel: this.deps.channel, error: messageOf(error) });
    });
    const listener = this.listener;
    this.listener = undefined;
    await listener?.close();
    await (this.queued ?? this.inFlight)?.catch((error: unknown) => {
      this.deps.log.warn('config: a refresh failed during stop', { error: messageOf(error) });
    });
  }

  refresh(): Promise<string[]> {
    if (this.inFlight) {
      const again = (): Promise<string[]> => {
        this.queued = undefined;
        return this.refresh();
      };
      this.queued ??= this.inFlight.then(again, again);
      return this.queued;
    }
    const run = this.load().finally(() => {
      this.inFlight = undefined;
    });
    this.inFlight = run;
    return run;
  }

  private async load(): Promise<string[]> {
    let stored: Array<typeof configOverrides.$inferSelect>;
    try {
      stored = await this.deps.db
        .select()
        .from(configOverrides)
        .where(or(ne(configOverrides.scope, 'machine'), eq(configOverrides.scopeId, this.deps.machineId)));
    } catch (cause) {
      throw new LaunchwrightError('config.load', `Cannot read the config overrides: ${messageOf(cause)}. Run \`lw db migrate\`.`, { cause });
    }
    const next = this.parse(stored);
    if (this.started) this.keepBootOnly(next);
    return this.deps.cache.replace(next);
  }

  /** The cache rows of the stored rows. A row of an unknown key or scope, a family pattern or a secret key is left out. */
  private parse(stored: Array<typeof configOverrides.$inferSelect>): RowMap {
    const next: RowMap = new Map();
    const known = new Set<string>([...SCOPES, ...this.deps.scopes]);
    for (const r of stored) {
      const entry = this.deps.registry.find(r.key);
      if (!entry || (entry.family && r.key === entry.key) || !known.has(r.scope)) continue;
      if (entry.secret) {
        this.deps.log.warn('config: a stored row of a secret key is ignored', { key: r.key, scope: r.scope });
        continue;
      }
      const parsed = entry.schema.safeParse(r.value);
      const row: OverrideRow = {
        scope: r.scope as ConfigScope,
        scopeId: r.scopeId,
        value: parsed.success ? parsed.data : undefined,
        invalid: !parsed.success,
        updatedBy: r.updatedBy,
        updatedAt: r.updatedAt,
        reason: r.reason,
      };
      if (!parsed.success) {
        row.error = zodMessage(parsed.error);
        row.stored = r.value;
        this.logInvalid(r.key, row);
      }
      const rows = next.get(r.key) ?? new Map<string, OverrideRow>();
      rows.set(slot(row.scope, row.scopeId), row);
      next.set(r.key, rows);
    }
    return next;
  }

  /** A `bootOnly` key keeps the rows of the first load. */
  private keepBootOnly(next: RowMap): void {
    for (const key of new Set([...this.deps.cache.storedKeys(), ...next.keys()])) {
      if (this.deps.registry.find(key)?.bootOnly !== true) continue;
      const kept = this.deps.cache.rowsOf(key);
      if (kept) next.set(key, new Map(kept));
      else next.delete(key);
    }
  }

  /** Logs `config.stored.invalid` the first time a key holds this invalid value. */
  private logInvalid(key: string, row: OverrideRow): void {
    const seen = `${key}\n${JSON.stringify(row.stored)}`;
    if (this.loggedInvalid.has(seen)) return;
    this.loggedInvalid.add(seen);
    this.deps.log.warn('config.stored.invalid', { key, scope: row.scope, scopeId: row.scopeId, error: row.error });
  }

  /** Runs `tick` every `ms` on the clock until `signal` aborts. */
  private async tickEvery(ms: number, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.deps.clock.sleep(ms, signal);
      } catch (error) {
        if (signal.aborted) return;
        throw error;
      }
      await this.tick();
    }
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    try {
      await this.connectListener();
    } catch (error) {
      this.deps.log.warn('config: LISTEN failed, the interval refresh goes on', { channel: this.deps.channel, error: messageOf(error) });
    }
    try {
      await this.refresh();
    } catch (error) {
      this.deps.log.warn('config: refresh failed, the cache keeps the last values', { error: messageOf(error) });
    }
  }

  private connectListener(): Promise<void> {
    if (!this.deps.listen || this.listener || this.stopped) return Promise.resolve();
    const listen = this.deps.listen;
    this.connecting ??= (async () => {
      try {
        const listener = await listen(
          this.deps.channel,
          () => {
            if (this.stopped) return;
            this.refresh().catch((error: unknown) => {
              this.deps.log.warn('config: refresh after NOTIFY failed', { error: messageOf(error) });
            });
          },
          (error) => {
            this.listener = undefined;
            this.deps.log.warn('config: the LISTEN connection is lost, the next tick opens a new one', { error: error.message });
          },
        );
        if (this.stopped) await listener.close();
        else this.listener = listener;
      } finally {
        this.connecting = undefined;
      }
    })();
    return this.connecting;
  }
}
