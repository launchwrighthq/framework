// db.listen() on PGlite: a NOTIFY of the same instance reaches the listener. Pg runs in integration/services/listen.test.mts.
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../../../src/index.mts';
import { checkChannel } from '../../../src/services/listen.mts';

const opened: Db[] = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
async function pglite(): Promise<Db> {
  const db = await createDb({ driver: 'pglite' });
  opened.push(db);
  return db;
}

describe('listen', () => {
  it('gives each NOTIFY payload until unlisten runs', async () => {
    const db = await pglite();
    const got: string[] = [];
    const unlisten = await db.listen('lw_listen_test', (payload) => got.push(payload));
    await db.execute(sql`select pg_notify('lw_listen_test', 'one')`);
    await vi.waitFor(() => expect(got).toEqual(['one']));
    await unlisten();
    await unlisten();
    await db.execute(sql`select pg_notify('lw_listen_test', 'two')`);
    await db.execute(sql`select 1`);
    expect(got).toEqual(['one']);
  });

  it('refuses a listen inside a transaction', async () => {
    const db = await pglite();
    await expect(db.transaction((tx) => tx.listen('lw_listen_test', () => undefined))).rejects.toMatchObject({ code: 'db.listen.scope' });
  });

  it('refuses a channel name that needs quotes', async () => {
    const db = await pglite();
    await expect(db.listen('Bad-Channel', () => undefined)).rejects.toMatchObject({ code: 'db.listen.channel' });
    expect(() => checkChannel('lw; drop table x')).toThrow(expect.objectContaining({ code: 'db.listen.channel' }));
    expect(checkChannel('lw_config')).toBe('lw_config');
  });
});
