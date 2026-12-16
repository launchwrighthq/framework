import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opsTables } from '../../../../src/schema.mts';
import { EDGE_SILENCE, SilenceWatch, statusTables, WATCHDOG_SILENCE } from '../../../../src/status/index.mts';
import { HOME, routerRig } from '../../../support/router.mts';

const MINUTE = 60_000;

let db: Db;
beforeEach(async () => {
  db = await createTestDb([...statusTables, ...opsTables]);
});
afterEach(async () => {
  await db.close();
});

function watchRig(spec = EDGE_SILENCE, silentMs = 5 * MINUTE) {
  const rig = routerRig(db);
  const watch = new SilenceWatch({ db, router: rig.router, clock: rig.clock, spec, silentMs });
  /** Checks once a minute for `minutes` minutes and gives the keys of the events that went out. */
  const checkFor = async (minutes: number): Promise<string[]> => {
    const raised: string[] = [];
    for (let i = 0; i < minutes; i += 1) {
      const event = await watch.check();
      if (event !== undefined) raised.push(event.key);
      await rig.clock.advance(MINUTE);
    }
    return raised;
  };
  return { rig, watch, checkFor };
}

describe('SilenceWatch', () => {
  it('raises uptime.edge.silent when no Worker batch came for 5 minutes', async () => {
    const { rig, watch, checkFor } = watchRig();
    await watch.beat();
    expect(await checkFor(5)).toEqual([]);
    expect(await checkFor(1)).toEqual(['uptime.edge.silent']);
    expect(await checkFor(3)).toEqual([]);
    expect(rig.bot.sends(HOME).map((c) => String(c.params.text).split('\n').slice(0, 4))).toEqual([['🔴 <b>CRITICAL</b>  #uptime', '<b>The status Worker sent no uptime batch</b>', '', 'Nothing came for 5 minutes.']]);
  });

  it('starts the clock at the first check when no batch ever came', async () => {
    const { checkFor } = watchRig();
    expect(await checkFor(5)).toEqual([]);
    expect(await checkFor(1)).toEqual(['uptime.edge.silent']);
  });

  it('resolves the silence at the next batch and edits the message', async () => {
    const { rig, watch, checkFor } = watchRig();
    await checkFor(6);
    expect(await watch.beat()).toBe(true);
    expect(rig.bot.edits()).toHaveLength(1);
    expect(await watch.beat()).toBe(false);
    expect(await checkFor(5)).toEqual([]);
  });

  it('raises alertmanager.watchdog.silent when no Watchdog came for 10 minutes', async () => {
    const { watch, checkFor } = watchRig(WATCHDOG_SILENCE, 10 * MINUTE);
    await watch.beat();
    expect(await checkFor(10)).toEqual([]);
    expect(await checkFor(1)).toEqual(['alertmanager.watchdog.silent']);
  });

  it('raises the silence again at the next check when the first send reached no chat', async () => {
    const { rig, checkFor } = watchRig();
    await checkFor(5);
    rig.bot.failing.add(HOME);
    await expect(checkFor(1)).rejects.toMatchObject({ code: 'ops.status.deliver' });
    rig.bot.failing.delete(HOME);
    expect(await checkFor(1)).toEqual(['uptime.edge.silent']);
  });
});
