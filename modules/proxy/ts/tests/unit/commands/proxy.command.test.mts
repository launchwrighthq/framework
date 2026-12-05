import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { proxyCommand } from '../../../src/commands/proxy.command.mts';
import type { FakeProxyProvider, ProxyPool } from '../../../src/index.mts';
import { proxyTables } from '../../../src/schema.mts';
import { insertAssignment, insertBan, insertExit, makePool, sealedBox, standingClock } from '../../support/pool.mts';

const dbs: Db[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.close();
});

async function setup(): Promise<{ pool: ProxyPool; db: Db }> {
  const db = await createTestDb(proxyTables);
  dbs.push(db);
  const clock = standingClock('2026-11-16T12:00:00.000Z');
  const box = sealedBox();
  const pool = makePool(db, { profiles: { dc: { driver: 'fake' }, ipr: { driver: 'iproyal', username: 'u', password: 'gateway-pass' } }, tasks: { t: 'dc' } }, { clock, box });
  const now = clock.date();
  await insertExit(db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1', password: 'row-pass-a' }, now);
  await insertExit(db, box, { profile: 'dc', id: 'b', country: 'DE', ip: '198.51.100.2', password: 'row-pass-b' }, now);
  await insertAssignment(db, { exit: 'dc:a', task: 't', holder: 'h1' }, now);
  await insertAssignment(db, { exit: 'dc:a', task: 'u', holder: 'h2' }, now);
  await insertBan(db, { exit: 'dc:b', task: 't' }, now);
  return { pool, db };
}

async function run(pool: ProxyPool, args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await proxyCommand.run(args, { cwd: '.', out: (l) => out.push(l), err: (l) => err.push(l), open: async () => ({ pool, close: async () => undefined }) });
  return { code, out, err };
}

describe('lw proxy', () => {
  it('prints per profile the valid exits per country, the live assignments per task and the bans', async () => {
    const { pool } = await setup();
    expect(await run(pool, ['status'])).toEqual({
      code: 0,
      out: ['profile dc (fake): breaker closed; exits DE 1, US 1; live t 1, u 1; bans 1', 'profile ipr (iproyal): breaker closed; exits none; live none; bans 0'],
      err: [],
    });
  });

  it('syncs one inventory profile and prints what changed', async () => {
    const { pool } = await setup();
    const listed = (pool.profiles.get('dc') as FakeProxyProvider).proxies.length;
    const result = await run(pool, ['sync', '--profile', 'dc']);
    expect(result).toEqual({ code: 0, out: [`profile dc: listed; listed ${listed}, added ${listed}, changed 0, invalidated 2, released 2`], err: [] });
  });

  it('probes one exit of a profile and prints its exit country', async () => {
    const { pool } = await setup();
    (pool.profiles.get('dc') as FakeProxyProvider).setProbe(undefined, { ok: true, exitIp: '192.0.2.9', country: 'US' });
    expect(await run(pool, ['probe', '--profile', 'dc'])).toEqual({ code: 0, out: ['profile dc: ok; exit country US'], err: [] });
  });

  it('refuses sync of a gateway profile, which has no exit list', async () => {
    const { pool } = await setup();
    const result = await run(pool, ['sync', '--profile', 'ipr']);
    expect({ code: result.code, err: result.err.map((l) => l.split(':')[0]) }).toEqual({ code: 1, err: ['proxy.sync.inventory'] });
  });

  it('prints the usage and exits 2 for an unknown subcommand', async () => {
    const { pool } = await setup();
    const result = await run(pool, ['nope']);
    expect({ code: result.code, usage: result.err[0]?.startsWith('usage: lw proxy status') }).toEqual({ code: 2, usage: true });
  });
});
