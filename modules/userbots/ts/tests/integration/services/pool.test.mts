// Two servers over one Postgres: the lease of an account.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { userbotsTables } from '../../../src/schema.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { addAccount, errorOf, fakeTelegram, rowsById, server } from '../../support/world.mts';

const worker = await committedDb({ tables: userbotsTables });
let second: Db;
let telegram: FakeUserbotTelegram;
beforeAll(async () => {
  second = await createDb({ driver: 'pg', url: worker.url });
});
afterAll(async () => {
  await second.close();
});
beforeEach(() => {
  telegram = fakeTelegram();
});

interface Gate {
  reached: Promise<void>;
  open: () => void;
  hold: () => Promise<void>;
}

/** Holds a run inside its body until `open`. */
function gate(): Gate {
  let reach!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((done) => (reach = done));
  const opened = new Promise<void>((done) => (open = done));
  return {
    reached,
    open,
    hold: () => {
      reach();
      return opened;
    },
  };
}

describe('Userbots on two servers', () => {
  it('gives no capacity while the other server holds the only account', async () => {
    const id = await addAccount(worker.db, telegram, 'a');
    const g = gate();
    const held = server(worker.db, telegram).pool.run({ kind: 'call' }, async (link) => {
      await g.hold();
      return link.account.id;
    });
    await g.reached;
    const err = await errorOf(server(second, telegram).pool.run({ kind: 'call' }, async () => 1));
    expect(err).toMatchObject({ code: 'userbots.no_capacity', readyAt: (await rowsById(worker.db))[id]?.leasedUntil });
    g.open();
    expect(await held).toBe(id);
    expect((await rowsById(worker.db))[id]).toMatchObject({ callsToday: 1, leasedUntil: null, leasedBy: null });
  });

  it('gives the other account to the second server', async () => {
    const ids = [await addAccount(worker.db, telegram, 'a'), await addAccount(worker.db, telegram, 'b')];
    const g = gate();
    const held = server(worker.db, telegram).pool.run({ kind: 'call' }, async (link) => {
      await g.hold();
      return link.account.id;
    });
    await g.reached;
    const other = await server(second, telegram).pool.run({ kind: 'call' }, async (link) => link.account.id);
    g.open();
    expect([await held, other].sort()).toEqual(ids);
  });

  it('never opens one account twice in a race of ten runs', async () => {
    for (const name of ['a', 'b', 'c'] as const) await addAccount(worker.db, telegram, name, { gapSeconds: 0 });
    const servers = [server(worker.db, telegram), server(second, telegram)];
    const runs = Array.from({ length: 10 }, (_, i) => servers[i % 2]?.pool.run({ kind: 'call' }, async (link) => link.invoke('users.GetUsers', { id: [{ className: 'InputUserSelf' }] })));
    const results = await Promise.allSettled(runs);
    const done = results.filter((r) => r.status === 'fulfilled').length;
    expect(results.filter((r) => r.status === 'rejected').map((r) => (r.reason as { code: string }).code)).toEqual(Array(10 - done).fill('userbots.no_capacity'));
    expect(done).toBeGreaterThanOrEqual(3);
    expect(telegram.overlaps).toBe(0);
    const rows = Object.values(await rowsById(worker.db));
    expect(rows.reduce((n, r) => n + r.callsToday, 0)).toBe(done);
  });

  it('takes an account back when the lease of a dead server is over', async () => {
    const until = new Date('2026-03-10T12:00:00.000Z');
    const id = await addAccount(worker.db, telegram, 'a', { leasedBy: 'a-dead-server', leasedUntil: until });
    expect(await server(second, telegram).pool.run({ kind: 'call' }, async (link) => link.account.id)).toBe(id);
  });
});
