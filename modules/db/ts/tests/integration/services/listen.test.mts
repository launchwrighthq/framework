// db.listen() on the worker database of lw test: one held pool connection per listener.
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../../../src/index.mts';
import { sourceDatabase } from '../../../src/testing/index.mts';

const url = await sourceDatabase({});
const opened: Db[] = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
async function open(applicationName: string): Promise<Db> {
  const db = await createDb({ driver: 'pg', url, session: { applicationName } });
  opened.push(db);
  return db;
}

const channel = `lw_listen_${process.pid}`;
const listenerApp = `lw_listener_${process.pid}`;

describe('listen on pg', () => {
  it('gives each NOTIFY of another connection until unlisten runs', async () => {
    const listener = await open(listenerApp);
    const sender = await open(`lw_sender_${process.pid}`);
    const got: string[] = [];
    const unlisten = await listener.listen(channel, (payload) => got.push(payload));
    await sender.execute(sql`select pg_notify(${channel}, 'one')`);
    await vi.waitFor(() => expect(got).toEqual(['one']));
    await unlisten();
    await sender.execute(sql`select pg_notify(${channel}, 'two')`);
    await listener.execute(sql`select 1`);
    expect(got).toEqual(['one']);
  });

  it('calls onLost once when the server ends the held connection', async () => {
    const listener = await open(listenerApp);
    const killer = await open(`lw_killer_${process.pid}`);
    const lost: Error[] = [];
    const unlisten = await listener.listen(channel, () => undefined, (error) => lost.push(error));
    await killer.execute(sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${listenerApp}`);
    await vi.waitFor(() => expect(lost).toHaveLength(1));
    await unlisten();
    expect(await listener.execute(sql`select 1 as ok`)).toMatchObject({ rows: [{ ok: 1 }] });
  });
});
