// LISTEN on one connection, for `db.listen()`: a held node-postgres client, or PGlite in process.
import type { PGlite } from '@electric-sql/pglite';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type pg from 'pg';

/** Runs UNLISTEN and gives the connection back. A second call does nothing. */
export type Unlisten = () => Promise<void>;

/** A channel name that needs no quotes in SQL: lower case letters, digits and "_", at most 63 characters. */
export const CHANNEL_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/** Gives `channel`, or throws `db.listen.channel` for a name outside `CHANNEL_NAME`. */
export function checkChannel(channel: string): string {
  if (!CHANNEL_NAME.test(channel)) {
    throw new LaunchwrightError('db.listen.channel', `Channel "${channel}" is invalid. Use lower case letters, digits and "_", at most 63 characters.`, {
      context: { channel },
    });
  }
  return channel;
}

/** `cause` as an Error: an Error as it is, any other value as an Error with its message. */
export function errorOf(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(messageOf(cause));
}

function listenFailed(statement: string, channel: string, cause: unknown): LaunchwrightError {
  return new LaunchwrightError('db.listen', `${statement} ${channel} failed: ${errorOf(cause).message}`, { cause, context: { channel } });
}

/**
 * LISTEN on `client`, which the caller holds. `release` gives the client back; with an error, the
 * pool drops it. `onLost` runs once when the client fails after LISTEN, and the client is then released.
 */
export async function listenPg(
  client: pg.ClientBase,
  release: (error?: Error) => void,
  channel: string,
  onNotify: (payload: string) => void,
  onLost: (error: Error) => void,
): Promise<Unlisten> {
  let listening = false;
  let done = false;
  const onNotification = (message: pg.Notification): void => {
    if (message.channel === channel) onNotify(message.payload ?? '');
  };
  const finish = (error?: Error): void => {
    if (done) return;
    done = true;
    client.off('notification', onNotification);
    client.off('error', onError);
    release(error);
  };
  function onError(error: Error): void {
    finish(error);
    if (listening) onLost(error);
  }
  client.on('notification', onNotification);
  client.on('error', onError);
  try {
    await client.query(`LISTEN ${channel}`);
  } catch (cause) {
    finish(errorOf(cause));
    throw listenFailed('LISTEN', channel, cause);
  }
  listening = true;
  return async () => {
    if (done) return;
    try {
      await client.query(`UNLISTEN ${channel}`);
    } catch (cause) {
      finish(errorOf(cause));
      throw listenFailed('UNLISTEN', channel, cause);
    }
    finish();
  };
}

/** LISTEN on a PGlite instance. A NOTIFY reaches it only from the same instance, in this process. */
export async function listenPglite(client: PGlite, channel: string, onNotify: (payload: string) => void): Promise<Unlisten> {
  let unsubscribe: () => Promise<void>;
  try {
    unsubscribe = await client.listen(channel, onNotify);
  } catch (cause) {
    throw listenFailed('LISTEN', channel, cause);
  }
  let done = false;
  return async () => {
    if (done) return;
    done = true;
    try {
      await unsubscribe();
    } catch (cause) {
      throw listenFailed('UNLISTEN', channel, cause);
    }
  };
}
