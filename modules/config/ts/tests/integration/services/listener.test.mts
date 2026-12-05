// LISTEN/NOTIFY on the worker database of the test Postgres.
import { type Db, openDb } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigService, configTables, pgListen } from '../../../src/index.mts';
import { registry } from '../../support/registry.mts';

const { db: admin, url } = await committedDb({ tables: configTables });
const dbs: Db[] = [];
const services: ConfigService[] = [];

describe('ConfigService on Postgres', () => {
  afterAll(async () => {
    for (const s of services) await s.stop();
    for (const d of dbs) await d.close();
  });

  async function service(machineId: string): Promise<ConfigService> {
    const db = openDb({ driver: 'pg', url });
    dbs.push(db);
    const s = new ConfigService({ db, registry, machineId, refreshMs: 0, listen: pgListen(db) });
    await s.start();
    services.push(s);
    return s;
  }

  it('gives no listener for PGlite', () => {
    const pglite = openDb({ driver: 'pglite' });
    dbs.push(pglite);
    expect(pgListen(pglite)).toBeUndefined();
  });

  it('refreshes another process at once through NOTIFY, with the interval off', async () => {
    const reader = await service('reader');
    const writer = await service('writer');
    const changed = new Promise<string[]>((resolve) => reader.subscribe(['feed.mode'], resolve));
    await writer.set('feed.mode', 'fast', 'ann', 'notify test');
    expect(await changed).toEqual(['feed.mode']);
    expect(reader.get('feed.mode')).toBe('fast');

    const reset = new Promise<string[]>((resolve) => reader.subscribe(['feed.mode'], resolve));
    await writer.reset('feed.mode', 'ann', 'notify test');
    expect(await reset).toEqual(['feed.mode']);
    expect(reader.get('feed.mode')).toBe('safe');
  });

  it('refuses a channel name that needs quoting', async () => {
    const listen = pgListen(admin);
    await expect(listen?.('bad-channel', () => undefined, () => undefined)).rejects.toMatchObject({ code: 'config.channel' });
  });
});
