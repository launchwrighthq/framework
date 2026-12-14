// Two status app replicas on one Postgres, where two transactions really overlap. PGlite runs
// one transaction at a time, so this case runs on the test Postgres of lw test.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { opsTables } from '../../../../src/schema.mts';
import { type StatusEvent, statusTables } from '../../../../src/status/index.mts';
import { FakeBotApi } from '../../../support/bot-api.mts';
import { HOME, makeEvent, routerRig } from '../../../support/router.mts';

const worker = await committedDb({ tables: [...statusTables, ...opsTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

/** Two routers, each on its own connection pool, that share one clock and one Bot API. */
async function replicas() {
  const clock = fakeClock('2026-12-13T12:00:00Z');
  const bot = new FakeBotApi();
  const pools = [await createDb({ driver: 'pg', url: worker.url }), await createDb({ driver: 'pg', url: worker.url })];
  open.push(...pools);
  return { bot, rigs: pools.map((db) => routerRig(db, {}, { clock, bot })) };
}

const both = async (rigs: ReturnType<typeof routerRig>[], events: StatusEvent[]) => Promise.all(rigs.map((r) => r.router.routeMany(events)));

describe('StatusRouter on two replicas', () => {
  it('sends each event once when both replicas route it', async () => {
    const { bot, rigs } = await replicas();
    const events = [
      ...Array.from({ length: 5 }, (_, i) => makeEvent({ key: `probe.s${i}`, title: `supplier ${i} failed` })),
      makeEvent({ source: 'mail', key: 'mail.disk', title: 'disk full', mail: { from: 'am@example.com', subject: 'disk full', messageId: '<d1@example.com>' } }),
    ];
    await both(rigs, events);
    expect(bot.sends(HOME).map((c) => String(c.params.text)).sort()).toEqual(
      events.map((e) => `<b>WARNING</b> ${e.source}: ${e.title}`).sort(),
    );
  });

  it('sends one resolved reply when both replicas route the resolve', async () => {
    const { bot, rigs } = await replicas();
    await both(rigs, [makeEvent({ severity: 'critical' })]);
    await both(rigs, [makeEvent({ state: 'resolved', title: 'vast: balance back above 20' })]);
    expect(bot.sends(HOME).map((c) => c.params.reply_parameters !== undefined)).toEqual([false, true]);
    expect(bot.edits()).toHaveLength(1);
  });
});
