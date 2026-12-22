// The Telegram accounts of the playground: the showcase seeds four of them on the fake Telegram, and
// a lookup through the app takes one that is ready.
import { DB } from '@launchwrighthq/db';
import { USERBOT_ACCOUNTS, USERBOTS } from '@launchwrighthq/userbots';
import { accounts } from '@launchwrighthq/userbots/schema';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { showcaseProviders } from '../../examples/showcase/index.mts';
import { seedStaff } from '../../examples/showcase/staff.mts';
import { seedUserbots } from '../../examples/showcase/userbots.mts';
import { demoTelegram } from '../../apps/api/src/domain/userbots/telegram.mts';
import { bootPlayground } from '../support/playground.mts';

const { clock, providers } = showcaseProviders();
let booted: Awaited<ReturnType<typeof bootPlayground>>;
beforeAll(async () => {
  booted = await bootPlayground({ extra: providers });
  await seedUserbots(booted.app, clock, await seedStaff(booted.app, clock));
});
afterAll(() => booted.app.shutdown());

it('seeds four accounts, one per state that an operator meets', async () => {
  const pool = booted.app.get(USERBOT_ACCOUNTS);
  const list = await pool.list();
  expect(list.map((a) => [a.label, a.state])).toEqual([
    ['Catalogue reader', 'resting'],
    ['New reader', 'active'],
    ['News reader', 'active'],
    ['Old reader', 'signed_out'],
  ]);
  expect(pool.figures(list)).toMatchObject({ total: 4, ready: 2, attention: 1 });
});

it('looks a public name up on the fake Telegram', async () => {
  const before = demoTelegram.calls.length;
  expect(await booted.app.get(USERBOTS).lookup('playground_news')).toMatchObject({ exists: true, kind: 'channel', title: 'Playground News' });
  expect(demoTelegram.calls.length).toBeGreaterThan(before);
  const used = (await booted.app.get(DB).select().from(accounts)).reduce((n, a) => n + a.lookupsToday, 0);
  expect(used).toBe(38 + 141 + 3 + 1);
});
