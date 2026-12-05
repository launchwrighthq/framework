// `LISTEN lw_config` on Postgres. PGlite has no LISTEN across processes, so it gets no listener.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

/** An open LISTEN. `close` runs UNLISTEN and gives the connection back to the pool. */
export interface ConfigListener {
  close(): Promise<void>;
}

/** Opens a LISTEN on one connection. The service gives this function to `ConfigService`. */
export type Listen = (channel: string, onNotify: (payload: string) => void, onLost: (error: Error) => void) => Promise<ConfigListener>;

/** A channel name that needs no quoting in SQL. */
export const CHANNEL_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * The `Listen` of a `pg` Db: `db.listen` holds one pool connection for LISTEN. Returns undefined for
 * PGlite. `onLost` runs when the connection fails; the service then opens a new one on its next
 * refresh tick.
 */
export function pgListen(db: Db): Listen | undefined {
  if (db.dialect !== 'pg') return undefined;
  return async (channel, onNotify, onLost) => {
    if (!CHANNEL_PATTERN.test(channel)) {
      throw new LaunchwrightError('config.channel', `Config channel "${channel}" must match ${CHANNEL_PATTERN.source}.`, { context: { key: 'config.channel' } });
    }
    let unlisten: () => Promise<void>;
    try {
      unlisten = await db.listen(channel, onNotify, onLost);
    } catch (cause) {
      throw new LaunchwrightError('config.listen', `LISTEN ${channel} failed: ${messageOf(cause)}`, { cause });
    }
    return {
      async close() {
        try {
          await unlisten();
        } catch (cause) {
          throw new LaunchwrightError('config.listen', `UNLISTEN ${channel} failed: ${messageOf(cause)}`, { cause });
        }
      },
    };
  };
}
