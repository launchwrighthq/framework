// The status app of apps/status through `startStatusApp`, the wiring that its `main` runs: the
// `opsStatus` section of `statusAppConfig`, which sets the Worker and Alertmanager routes, a queue
// worker and an HTTP server on a loopback port. The database is a migrated PGlite of its own, the
// queue the fake driver on a fake clock, and every Bot API call goes to the fake Bot API.
import { once } from 'node:events';
import type { AddressInfo, Server } from 'node:net';
import { DB, migrate, openDb } from '@launchwrighthq/db';
import { CLOCK, jsonLogger } from '@launchwrighthq/kernel';
import { statusAppConfig } from '@launchwrighthq/ops';
import { OPS_STATUS_APP, OPS_STATUS_ROUTER, statusAppFrom, statusEventJob, statusRouterFrom } from '@launchwrighthq/ops/status';
import { type FakeQueueDriver, QUEUE, registeredSchedules } from '@launchwrighthq/queue';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, playgroundSections } from '../../apps/api/src/main.mts';
import { type StatusServer, startStatusApp } from '../../apps/status/src/main.mts';
import { bindings, configWith, sizingProvider } from '../support/playground.mts';

/** A test bot token of the fake Bot API, read from the fake secrets store. Not a real token. */
const TOKEN = '7000000001:StatusTestTokenAAAAAAAAAAAAAAAAAAAAA';
const CHAT = '-1001234567890';
const DAY_MS = 86_400_000;
const STATUS_KINDS = ['ops.status_app', 'ops.status.edge_silence', 'ops.status.watchdog', 'ops.status.retention', 'ops.status.event'];
/** The poll interval of the worker on the fake clock, and a concurrency that claims every due job in one pass. */
const WORKER = { pollMs: 1_000, concurrency: 32 };

/**
 * The playground config with the `opsStatus` section of the template, the fake queue, a fake probe
 * and the test secrets. The webhook transport keeps the bot from polling the Bot API, and discovery
 * stays off so no supplier probe calls out. A drain with no lame-duck wait ends the test at once.
 */
const config = configWith((c) => {
  const secrets = c.modules['secrets'] as { drivers: Record<string, unknown> };
  const values = { STATUS_BOT_TOKEN: TOKEN, STATUS_EDGE_SECRET: 'test-edge-secret-0123456789abcdef', STATUS_ALERTMANAGER_TOKEN: 'test-alertmanager-token' };
  c.modules['secrets'] = { ...secrets, drivers: { ...secrets.drivers, fake: { values } } };
  c.modules['queue'] = { worker: WORKER };
  c.modules['ops'] = { status: { drivers: { fake: {} } }, alerts: { default: 'fake' } };
  c.drivers['local'] = { ...c.drivers['local'], queue: 'fake' };
  c['opsStatus'] = { ...statusAppConfig({ STATUS_HOME_CHAT_ID: CHAT }), transport: 'webhook', discover: false };
  c['kernel'] = { lifecycle: { lameDuckMs: 0 } };
});

const started: StatusServer[] = [];
afterEach(async () => {
  for (const s of started.splice(0)) await s.app.stop();
});

async function start(bot: FakeBotApi) {
  const clock = fakeClock('2026-12-15T00:00:00Z');
  const sections = playgroundSections({ config });
  const db = openDb(sections.db as Parameters<typeof openDb>[0]);
  await migrate(db, MIGRATIONS);
  const api = { fetch: (url: string, init: Parameters<FakeBotApi['fetch']>[1]) => bot.fetch(url, init), sleep: async () => undefined };
  const extra = [
    bindings('test-db-clock', ['db'], (app) => {
      app.instance(DB, db);
      app.instance(CLOCK, clock);
    }),
    bindings('test-bot-api', ['opsStatus'], (app) => {
      app.singleton(OPS_STATUS_ROUTER, (c) => statusRouterFrom(c, { api }));
      app.singleton(OPS_STATUS_APP, (c) => statusAppFrom(c, { api }));
    }),
    sizingProvider,
  ];
  const s = await startStatusApp(0, { sections, extra, signals: false, logger: jsonLogger({ write: () => undefined }) });
  started.push(s);
  if (!s.server.listening) await once(s.server, 'listening');
  return { ...s, clock, base: `http://127.0.0.1:${((s.server as Server).address() as AddressInfo).port}` };
}

describe('startStatusApp of apps/status', () => {
  it('boots with the template config and serves the Worker route once', async () => {
    const s = await start(new FakeBotApi());
    expect((await fetch(`${s.base}/health`)).status).toBe(200);
    const unsigned = await fetch(`${s.base}/ops/status/uptime`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(unsigned.status).toBe(401);
  });

  it('runs the status schedules and takes the job ops.status.event in its queue worker', async () => {
    const bot = new FakeBotApi();
    const s = await start(bot);
    expect(registeredSchedules().map((r) => r.def.kind)).toEqual(expect.arrayContaining(STATUS_KINDS.slice(0, 4)));
    // The first pass stores the next run of each schedule; a day later every one is due.
    // The maintenance timer of the worker runs on real time, so the test runs its passes. set() wakes
    // no sleeper: the claim loop of the started worker idles on the fake clock until one poll interval.
    await s.worker.maintain();
    s.clock.set(new Date(s.clock.now() + DAY_MS).toISOString());
    await s.worker.maintain();
    await s.worker.maintain();
    await s.app.get(QUEUE).dispatch(statusEventJob, { source: 'app', key: 'api.webhook', severity: 'critical', state: 'firing', title: 'webhook failing' });
    await s.clock.advance(WORKER.pollMs);
    // stop() waits for the jobs that the claim loop runs.
    await s.worker.stop();

    const jobs = [...(s.app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()];
    const states = Object.fromEntries(STATUS_KINDS.map((kind) => [kind, jobs.filter((j) => j.kind === kind).map((j) => j.state)]));
    expect(states).toEqual(Object.fromEntries(STATUS_KINDS.map((kind) => [kind, ['succeeded']])));
    const texts = bot.callsOf('sendMessage').flatMap((call) => (String(call.chat_id) === CHAT ? [String(call.text)] : []));
    expect(texts.filter((t) => t.split('\n')[0]?.endsWith(' <b>Supplier status</b>'))).toHaveLength(1);
    expect(texts.filter((t) => t.includes('<b>webhook failing</b>'))).toHaveLength(1);
  });
});
