import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, jsonLogger, safeEqual } from '@launchwrighthq/kernel';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeAlertSink, type FakeStatusProbe, type FetchLike, OPS_ALERT_SINKS, OPS_STATUS, opsProvider } from '../../../../src/index.mts';
import {
  OPS_STATUS_APP,
  OPS_STATUS_STORE,
  opsStatusProvider,
  renderStatus,
  STATUS_SCHEDULE,
  statusAppFrom,
  statusTables,
  TelegramBotApi,
} from '../../../../src/status/index.mts';
import { opsTables } from '../../../../src/schema.mts';

const TOKEN = '7000000001:AAH-fake-token-0123456789abcdefXYZ';
const CHAT = '-1001234567890';
const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'replay', 'status', 'telegram.json'), 'utf8')) as {
  responses: Record<string, { status: number; json: unknown }>;
};

/** A fake Bot API. It replays the recorded answers in the order the test scripts them, and keeps each call. */
class FakeBotApi {
  readonly calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  private readonly script: Array<[method: string, answer: string]> = [];

  then(...steps: Array<[string, string]>): this {
    this.script.push(...steps);
    return this;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    if (!m) throw new Error('fake Bot API: the URL is not a Bot API method URL');
    if (!safeEqual(m[1] ?? '', TOKEN)) throw new Error('fake Bot API: the token in the path is wrong');
    const step = this.script.shift();
    if (!step) throw new Error(`fake Bot API: unexpected call ${m[2]}`);
    if (step[0] !== m[2]) throw new Error(`fake Bot API: call ${m[2]}, the script expects ${step[0]}`);
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/json');
    this.calls.push({ method: m[2] as string, params: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
    const answer = fixture.responses[step[1]];
    if (!answer) throw new Error(`fake Bot API: no recorded answer ${step[1]}`);
    return new Response(JSON.stringify(answer.json), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };

  remaining(): number {
    return this.script.length;
  }
}

const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.shutdown();
});

function makeApp(opsStatus: Record<string, unknown>, probe: Record<string, unknown>, lines: string[]): App {
  const app = createApp({
    providers: [dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      secrets: { default: 'fake', drivers: { fake: { values: { TG_STATUS_TOKEN: TOKEN } } } },
      ops: { status: { drivers: { fake: probe } }, alerts: { default: 'fake' } },
      opsStatus: { chatId: CHAT, botToken: { secret: 'TG_STATUS_TOKEN' }, ...opsStatus },
    },
    env: 'production',
    logger: jsonLogger({ write: (l) => lines.push(l) }),
  });
  apps.push(app);
  return app;
}

async function setup(opsStatus: Record<string, unknown> = {}, probe: Record<string, unknown> = {}) {
  const lines: string[] = [];
  const app = makeApp(opsStatus, probe, lines);
  await app.boot();
  await createTables(app.get(DB), [...statusTables, ...opsTables]);
  const bot = new FakeBotApi();
  const sleeps: number[] = [];
  let now = new Date('2026-11-11T12:00:00.000Z');
  const status = statusAppFrom(app, {
    api: {
      fetch: (url, init) => bot.fetch(url, init),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    },
    now: () => now,
  });
  return {
    app,
    bot,
    lines,
    sleeps,
    status,
    probe: app.get(OPS_STATUS).driver('fake') as FakeStatusProbe,
    sink: app.get(OPS_ALERT_SINKS).driver() as FakeAlertSink,
    stored: () => app.get(OPS_STATUS_STORE).load(CHAT),
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}

const textOf = (call: { params: Record<string, unknown> } | undefined): string => String(call?.params.text);

describe('status app', () => {
  it('the first run posts the status message in HTML and stores its id per chat', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']);
    const run = await t.status.run();
    expect(run).toMatchObject({ action: 'posted', messageId: 101, alerted: [], held: [] });
    const [call] = t.bot.calls;
    expect(call?.params).toMatchObject({ chat_id: CHAT, parse_mode: 'HTML' });
    expect(textOf(call).split('\n')).toEqual([
      '<b>Supplier status</b>',
      '<b>OK</b> fake: balance 100.00 USD',
      '<b>Overall: OK, all 1 suppliers ok</b>',
      '<i>Updated 2026-11-11 12:00 UTC</i>',
    ]);
    expect(await t.stored()).toEqual({ chatId: CHAT, messageId: 101, states: { fake: { ok: true, low: false } }, alerts: {} });
  });

  it('the second run edits the same message instead of posting a new one', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'edited']);
    await t.status.run();
    t.advance(300_000);
    const run = await t.status.run();
    expect(run).toMatchObject({ action: 'edited', messageId: 101 });
    expect(t.bot.calls.map((c) => c.method)).toEqual(['sendMessage', 'editMessageText']);
    expect(t.bot.calls[1]?.params).toMatchObject({ chat_id: CHAT, message_id: 101, parse_mode: 'HTML' });
    expect(textOf(t.bot.calls[1])).toContain('Updated 2026-11-11 12:05 UTC');
  });

  it('an unchanged text counts as current', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'notModified']);
    await t.status.run();
    expect(await t.status.run()).toMatchObject({ action: 'unchanged', messageId: 101 });
  });

  it('a state change sends one alert message and raises it through the ops alert relay, once', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']);
    await t.status.run();

    t.probe.scenario = 'low';
    t.advance(300_000);
    t.bot.then(['editMessageText', 'edited'], ['sendMessage', 'sentAgain']);
    const failed = await t.status.run();
    expect(failed.alerted).toEqual([{ supplier: 'fake', kind: 'probe', to: 'fail' }]);
    expect(textOf(t.bot.calls[1])).toContain('<b>FAIL</b> fake: 12.50 USD balance is below the floor of 25');
    expect(textOf(t.bot.calls[1])).toContain('<b>Overall: FAIL, 1 of 1 suppliers need attention</b>');
    expect(textOf(t.bot.calls[2])).toBe('<b>FAIL</b> fake: 12.50 USD balance is below the floor of 25');
    expect(t.sink.delivered).toEqual([
      expect.objectContaining({ key: 'ops.status.change.fake.probe.fail', severity: 'critical', message: 'FAIL fake: 12.50 USD balance is below the floor of 25' }),
    ]);
    expect((await t.stored())?.messageId).toBe(101);

    // The same state on the next run: an edit, no alert.
    t.advance(300_000);
    t.bot.then(['editMessageText', 'edited']);
    expect((await t.status.run()).alerted).toEqual([]);

    // Back to ok: one recovery alert.
    t.probe.scenario = 'healthy';
    t.advance(300_000);
    t.bot.then(['editMessageText', 'edited'], ['sendMessage', 'sentAgain']);
    expect((await t.status.run()).alerted).toEqual([{ supplier: 'fake', kind: 'probe', to: 'ok' }]);
    expect(textOf(t.bot.calls.at(-1))).toBe('<b>OK</b> fake is ok again (balance 100.00 USD)');

    // A second fault inside the window: the state is stored, the alert is held back.
    t.probe.scenario = 'low';
    t.advance(300_000);
    t.bot.then(['editMessageText', 'edited']);
    const again = await t.status.run();
    expect(again.alerted).toEqual([]);
    expect(again.held).toEqual([{ supplier: 'fake', kind: 'probe', to: 'fail' }]);
    expect(t.sink.delivered.map((a) => a.key)).toEqual(['ops.status.change.fake.probe.fail', 'ops.status.change.fake.probe.ok']);
    expect(t.bot.remaining()).toBe(0);
  });

  it('a balance that crosses its threshold sends an alert while the probe stays ok', async () => {
    const t = await setup({ thresholds: { fake: 150 } });
    t.bot.then(['sendMessage', 'sent'], ['sendMessage', 'sentAgain']);
    const run = await t.status.run();
    expect(run.alerted).toEqual([{ supplier: 'fake', kind: 'balance', to: 'low' }]);
    expect(textOf(t.bot.calls[0])).toContain('<b>LOW</b> fake: balance 100.00 USD, below 150 USD');
    expect(textOf(t.bot.calls[1])).toBe('<b>LOW</b> fake: balance below 150 (balance 100.00 USD)');
    expect(t.sink.delivered[0]).toMatchObject({ key: 'ops.status.change.fake.balance.low', severity: 'warning' });
  });

  it('a deleted status message is posted again, and the new id is stored', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'gone'], ['sendMessage', 'sentAgain']).then(['editMessageText', 'edited']);
    await t.status.run();
    expect(await t.status.run()).toMatchObject({ action: 'reposted', messageId: 102 });
    expect((await t.stored())?.messageId).toBe(102);
    await t.status.run();
    expect(t.bot.calls[3]?.params).toMatchObject({ message_id: 102 });
  });

  it('another edit error fails the run and keeps the stored message', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'chatNotFound']);
    await t.status.run();
    await expect(t.status.run()).rejects.toMatchObject({ code: 'ops.status.telegram.api', context: { errorCode: 400, description: 'Bad Request: chat not found' } });
    expect((await t.stored())?.messageId).toBe(101);
  });

  it('a 429 waits retry_after seconds and sends again; a long wait fails with ops.status.telegram.rate', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'flood'], ['sendMessage', 'sent']);
    expect(await t.status.run()).toMatchObject({ action: 'posted', messageId: 101 });
    expect(t.sleeps).toEqual([3000]);

    t.bot.then(['editMessageText', 'floodLong']);
    await expect(t.status.run()).rejects.toMatchObject({ code: 'ops.status.telegram.rate', context: { retryAfterMs: 120_000 } });
    expect(t.sleeps).toEqual([3000]);
  });

  it('escapes every value for parse_mode HTML', () => {
    const text = renderStatus(
      'A & B <ops>',
      [{ supplier: 'x<y>', ok: false, detail: 'a <b> & "c"', alerted: false, quota: { used: 1, limit: 2, unit: '<GB>' } }],
      { 'x<y>': { ok: false, low: false } },
      {},
      new Date('2026-11-11T12:00:00Z'),
    );
    expect(text.split('\n').slice(0, 2)).toEqual(['<b>A &amp; B &lt;ops&gt;</b>', '<b>FAIL</b> x&lt;y&gt;: a &lt;b&gt; &amp; &quot;c&quot;, quota 1/2 &lt;GB&gt;']);
  });

  it('the token never appears in a log line, an error, or its causes', async () => {
    const t = await setup();
    const leaky = new TelegramBotApi(TOKEN, {
      fetch: async (url) => {
        throw new Error(`safeFetch POST ${url} failed`, { cause: new Error(`connect ECONNREFUSED for ${url}`) });
      },
    });
    const err = await leaky.sendMessage(CHAT, 'x').then(
      () => undefined,
      (e: unknown) => e as Error & { cause?: Error & { cause?: Error } },
    );
    expect(err?.message).toContain('api.telegram.org');
    const dump = JSON.stringify({ message: err?.message, stack: err?.stack, cause: err?.cause?.message, causeStack: err?.cause?.stack, root: err?.cause?.cause?.message });
    expect(dump).not.toContain(TOKEN);
    expect(dump).toContain('[redacted]');

    // A failing run through the app, then a good run: no log line holds the token.
    const failing = statusAppFrom(t.app, {
      api: {
        fetch: async (url) => {
          throw new Error(`request to ${url} failed`);
        },
      },
    });
    const runErr = (await failing.run().then(
      () => undefined,
      (e: unknown) => e,
    )) as Error;
    expect(runErr.message).not.toContain(TOKEN);
    t.bot.then(['sendMessage', 'sent']);
    await t.status.run();
    expect(t.lines.length).toBeGreaterThan(0);
    for (const line of t.lines) expect(line).not.toContain(TOKEN);
    expect(t.lines.some((l) => l.includes('"msg":"ops.status.run"'))).toBe(true);
  });
});

describe('opsStatusProvider', () => {
  it('binds the app and schedules ops.status_app every 5 minutes by default', async () => {
    const t = await setup();
    expect(t.app.get(OPS_STATUS_APP)).toBeDefined();
    expect(registeredSchedules().find((s) => s.name === STATUS_SCHEDULE)).toMatchObject({ cron: '*/5 * * * *', def: { kind: 'ops.status_app' } });
  });

  it.each([
    [{ chatId: undefined }, 'opsStatus.chatId'],
    [{ botToken: undefined }, 'opsStatus.botToken'],
    [{ thresholds: { runpod: 10 } }, 'opsStatus.thresholds.runpod'],
    [{ suppliers: ['vast'] }, 'opsStatus.suppliers'],
    [{ cron: 'every five minutes' }, 'opsStatus.cron'],
    [{ botToken: { secret: 'X', driver: 'vault' } }, 'opsStatus.botToken.driver'],
  ])('a missing or bad key fails boot with BootError that names it (%#)', async (cfg, key) => {
    const err = await Promise.resolve()
      .then(async () => {
        const app = makeApp(cfg, {}, []);
        await app.boot();
      })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain(key);
  });
});
