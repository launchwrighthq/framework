import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opsTables } from '../../../../src/schema.mts';
import { opsStatusConfig, StatusTargetStore, StatusUptime, statusTables } from '../../../../src/status/index.mts';
import type { UptimeBatch } from '../../../../src/status/services/wire.mts';
import { HOME, type RouterRig, routerRig } from '../../../support/router.mts';

const MINUTE = 60_000;
const API = 'https://api.example.test/health';

let db: Db;
beforeEach(async () => {
  db = await createTestDb([...statusTables, ...opsTables]);
});
afterEach(async () => {
  await db.close();
});

/** The uptime service on the router rig, with an own check that answers `app.status`. */
function uptimeRig(targets: unknown[] = [{ name: 'api', url: API }]) {
  const rig: RouterRig = routerRig(db);
  const app = { status: 200, calls: 0 };
  const uptime = new StatusUptime({
    config: opsStatusConfig.parse({ chatId: HOME, botToken: { secret: 'TG_STATUS_TOKEN' }, uptime: { targets } }),
    db,
    router: rig.router,
    clock: rig.clock,
    log: jsonLogger({ write: () => undefined }),
    fetch: async () => {
      app.calls += 1;
      return new Response('{"status":"ok"}', { status: app.status });
    },
  });
  /** One Worker minute: advance the clock, then take a batch with the Worker result `ok`. */
  const minute = async (ok: boolean, name = 'api', url = API): Promise<string[]> => {
    await rig.clock.advance(MINUTE);
    const batch: UptimeBatch = { at: rig.clock.date().toISOString(), results: [{ name, url, ok, status: ok ? 200 : 503, ms: 30, ...(ok ? {} : { error: 'status 503, expected 200' }) }] };
    return (await uptime.take(batch)).events.map((e) => `${e.key} ${e.state} ${e.severity}`);
  };
  return { rig, app, uptime, minute };
}

describe('StatusUptime', () => {
  it('sends one critical event after the second minute where the Worker and the app both fail', async () => {
    const { rig, app, minute } = uptimeRig();
    app.status = 503;
    expect(await minute(false)).toEqual([]);
    expect(rig.bot.sends(HOME)).toHaveLength(0);
    expect(await minute(false)).toEqual(['uptime.api firing critical']);
    const lines = String(rig.bot.sends(HOME)[0]?.params.text).split('\n');
    expect([...lines.slice(0, 4), ...lines.slice(-2)]).toEqual([
      '🔴 <b>CRITICAL</b>  #uptime',
      '<b>api is down</b>',
      '',
      'Worker: status 503, expected 200',
      '<a href="https://api.example.test/health">api.example.test/health</a>',
      'Mute key: <code>uptime.api</code>',
    ]);
    expect(await minute(false)).toEqual([]);
    expect(app.calls).toBe(3);
  });

  it('gives no down event for fail, pass, fail, pass', async () => {
    const { app, minute } = uptimeRig();
    app.status = 503;
    const seen = [await minute(false), await minute(true), await minute(false), await minute(true)];
    expect(seen.flat()).toEqual([]);
  });

  it('resolves the down event after two passed minutes and edits the message', async () => {
    const { rig, app, minute } = uptimeRig();
    app.status = 503;
    await minute(false);
    await minute(false);
    expect(await minute(true)).toEqual([]);
    expect(await minute(true)).toEqual(['uptime.api resolved critical']);
    expect(rig.bot.edits()).toHaveLength(1);
  });

  it('turns a Worker-only failure into one info event and its end into a resolved one', async () => {
    const { rig, minute } = uptimeRig();
    expect(await minute(false)).toEqual(['uptime.api.edge firing info']);
    expect(await minute(false)).toEqual([]);
    expect(await minute(true)).toEqual(['uptime.api.edge resolved info']);
    expect(rig.bot.sends(HOME).map((c) => String(c.params.text).split('\n')[0])).toEqual([
      '🔵 <b>INFO</b>  #uptime',
      '✅ <b>RESOLVED</b>  #uptime',
    ]);
  });

  it('needs the confirmations of the target before it is down', async () => {
    const { app, minute } = uptimeRig([{ name: 'api', url: API, confirmations: 3 }]);
    app.status = 503;
    expect([await minute(false), await minute(false)].flat()).toEqual([]);
    expect(await minute(false)).toEqual(['uptime.api firing critical']);
  });

  it('checks a deploy health target that the config does not name at its Worker URL', async () => {
    const { app, minute } = uptimeRig([]);
    app.status = 502;
    await minute(false, 'api-production', 'https://api.example.test/health');
    expect(await minute(false, 'api-production', 'https://api.example.test/health')).toEqual(['uptime.api-production firing critical']);
  });

  it('ignores a batch that is not newer than the last batch of the target', async () => {
    const { rig, app, uptime } = uptimeRig();
    app.status = 503;
    const batch: UptimeBatch = { at: rig.clock.date().toISOString(), results: [{ name: 'api', url: API, ok: false, status: 503, ms: 30 }] };
    expect((await uptime.take(batch)).targets).toEqual(['api']);
    expect((await uptime.take(batch)).targets).toEqual([]);
    expect((await new StatusTargetStore(db).get('api'))?.failCount).toBe(1);
  });

  it('puts the target row back when the down event reaches no chat', async () => {
    const { rig, app, minute } = uptimeRig();
    app.status = 503;
    await minute(false);
    rig.bot.failing.add(HOME);
    await expect(minute(false)).rejects.toMatchObject({ code: 'ops.status.uptime.route' });
    expect(await new StatusTargetStore(db).get('api')).toMatchObject({ state: 'unknown', failCount: 1 });
    rig.bot.failing.delete(HOME);
    expect(await minute(false)).toEqual(['uptime.api firing critical']);
  });
});
