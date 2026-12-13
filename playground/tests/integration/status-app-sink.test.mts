// An alert that the api app raises reaches the chat through the separate status app. The api app
// sets the alert sink `status`, which puts the queue job `ops.status.event` on the fake queue. The
// status app of apps/status takes that job on the same database and posts one message through
// the fake Bot API of the telegram module.
import { DB } from '@launchwrighthq/db';
import { type App, jsonLogger } from '@launchwrighthq/kernel';
import { OPS_ALERTS } from '@launchwrighthq/ops';
import { OPS_STATUS_ROUTER, opsStatusSinkProvider, statusEventJob, statusRouterFrom } from '@launchwrighthq/ops/status';
import { type FakeQueueDriver, parsePayload, QUEUE, standaloneContext } from '@launchwrighthq/queue';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { createStatusApp } from '../../apps/status/src/main.mts';
import { type Booted, bindings, bootPlayground, configWith } from '../support/playground.mts';

/** A test bot token of the fake Bot API, read from the fake secrets store. Not a real token. */
const TOKEN = '7000000001:StatusTestTokenAAAAAAAAAAAAAAAAAAAAA';
const CHAT = '-1001234567890';
const silent = jsonLogger({ write: () => undefined });

const open: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
  for (const app of open.splice(0).reverse()) await app.shutdown();
});

/** The playground config with the fake queue, the `status` alert sink and the test status bot. */
const config = configWith((c) => {
  const secrets = c.modules['secrets'] as { drivers: Record<string, unknown> };
  c.modules['secrets'] = { ...secrets, drivers: { ...secrets.drivers, fake: { values: { TG_STATUS_TOKEN: TOKEN } } } };
  c.modules['ops'] = { alerts: { default: 'status' } };
  c.drivers['local'] = { ...c.drivers['local'], queue: 'fake' };
  c['opsStatus'] = { chatId: CHAT, botToken: { secret: 'TG_STATUS_TOKEN' }, transport: 'webhook' };
});

/** The status app of apps/status on the database of `api`, with its router on the fake Bot API. */
async function statusApp(api: App, bot: FakeBotApi): Promise<App> {
  const db = api.get(DB);
  const extra = [
    bindings('test-shared-db', ['db'], (app) => app.instance(DB, db)),
    bindings('test-bot-api', ['opsStatus'], (app) => app.singleton(OPS_STATUS_ROUTER, (c) => statusRouterFrom(c, { api: { fetch: (url, init) => bot.fetch(url, init), sleep: async () => undefined } }))),
  ];
  const app = await createStatusApp({ sections: playgroundSections({ config }), extra, logger: silent });
  open.push(app);
  await app.boot();
  return app;
}

describe('the status app of apps/status', () => {
  it('posts one message for an alert that the api app raises with the status sink', async () => {
    const booted: Booted = await bootPlayground({ config, extra: [opsStatusSinkProvider] });
    open.push(booted.app);
    const bot = new FakeBotApi();
    const status = await statusApp(booted.app, bot);

    await booted.app.get(OPS_ALERTS).raise({ key: 'api.webhook', severity: 'critical', message: 'webhook failing' });
    const queued = [...(booted.app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()].filter((j) => j.kind === statusEventJob.kind);
    expect(queued).toHaveLength(1);

    const job = queued[0]!;
    await statusEventJob.handle(
      parsePayload(statusEventJob, job.payload),
      standaloneContext({ id: job.id, kind: job.kind, attempts: 1, maxAttempts: 5, tenantId: null, container: status, log: silent }),
    );
    const sent = bot.callsOf('sendMessage');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chat_id: CHAT, parse_mode: 'HTML' });
    expect(sent[0]?.text).toContain('webhook failing');
  });
});
