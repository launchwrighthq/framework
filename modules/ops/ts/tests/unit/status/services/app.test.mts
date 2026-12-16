import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BaseDriver, BootError, createApp, jsonLogger, LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type FetchLike,
  money,
  OPS_STATUS,
  opsProvider,
  STATUS_SPEC_VERSION,
  type StatusProbe,
  type StatusReading,
} from '../../../../src/index.mts';
import {
  type BoardRow,
  OPS_STATUS_APP,
  OPS_STATUS_STORE,
  type ProbeState,
  opsStatusProvider,
  renderStatus,
  RUN_CLAIM,
  RUN_CLAIM_MS,
  STATUS_SCHEDULE,
  statusAppFrom,
  statusTables,
  statusTargets,
  TARGET_SEEN_MS,
  TelegramBotApi,
} from '../../../../src/status/index.mts';
import type { RouteResult, StatusEvent, StatusEventSink } from '../../../../src/status/services/event.mts';
import { opsTables } from '../../../../src/schema.mts';

const TOKEN = '7000000001:AAH-fake-token-0123456789abcdefXYZ';
const CHAT = '-1001234567890';
const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'replay', 'status', 'telegram.json'), 'utf8')) as {
  responses: Record<string, { status: number; json: unknown }>;
};

/**
 * A fake Bot API. It replays the recorded answers in the order the test scripts them, and keeps
 * each call. With `auto`, a call past the script answers `sent` or `edited`.
 */
class FakeBotApi {
  readonly calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  auto = false;
  private readonly script: Array<[method: string, answer: string]> = [];

  then(...steps: Array<[string, string]>): this {
    this.script.push(...steps);
    return this;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    if (!m) throw new Error('fake Bot API: the URL is not a Bot API method URL');
    if (!safeEqual(m[1] ?? '', TOKEN)) throw new Error('fake Bot API: the token in the path is wrong');
    const method = m[2] as string;
    const step = this.script.shift() ?? (this.auto ? [method, method === 'sendMessage' ? 'sent' : 'edited'] : undefined);
    if (!step) throw new Error(`fake Bot API: unexpected call ${method}`);
    if (step[0] !== method) throw new Error(`fake Bot API: call ${method}, the script expects ${step[0]}`);
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/json');
    this.calls.push({ method, params: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
    const answer = fixture.responses[step[1]];
    if (!answer) throw new Error(`fake Bot API: no recorded answer ${step[1]}`);
    return new Response(JSON.stringify(answer.json), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };

  remaining(): number {
    return this.script.length;
  }
}

/** A router that keeps each event. `fail` makes the next routeMany reject. */
class FakeRouter implements StatusEventSink {
  readonly events: StatusEvent[] = [];
  fail = false;

  async route(event: StatusEvent): Promise<RouteResult> {
    this.events.push(event);
    return { eventId: String(this.events.length), delivered: [CHAT], dropped: false, muted: false, held: false, duplicate: false };
  }

  async routeMany(events: StatusEvent[]): Promise<RouteResult[]> {
    if (this.fail) {
      this.fail = false;
      throw new LaunchwrightError('ops.status.test', 'the router is down');
    }
    return Promise.all(events.map((e) => this.route(e)));
  }
}

/** A project probe whose balance or error the test sets between runs. */
class DialProbe extends BaseDriver implements StatusProbe {
  balance = 100;
  error: string | undefined;
  calls = 0;

  constructor() {
    super('dial', STATUS_SPEC_VERSION, ['auth', 'balance']);
  }

  async probe(): Promise<StatusReading> {
    this.calls += 1;
    if (this.error) throw new LaunchwrightError(this.error, `dial: failed with ${this.error}`);
    return { ok: true, balance: money(this.balance, 'USD'), detail: `${this.balance} USD left` };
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
  const router = new FakeRouter();
  const sleeps: number[] = [];
  let now = new Date('2026-11-11T12:00:00.000Z');
  const status = statusAppFrom(app, {
    api: {
      fetch: (url, init) => bot.fetch(url, init),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    },
    router,
    now: () => now,
  });
  return {
    app,
    bot,
    router,
    lines,
    sleeps,
    status,
    stored: () => app.get(OPS_STATUS_STORE).load(CHAT),
    /** Replaces the `fake` probe with a dial that the test turns. */
    dial(): DialProbe {
      const d = new DialProbe();
      app.get(OPS_STATUS).extend('fake', () => d);
      bot.auto = true;
      return d;
    },
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    at: () => now.getTime(),
  };
}

const textOf = (call: { params: Record<string, unknown> } | undefined): string => String(call?.params.text);
const brief = (events: StatusEvent[]): string[] => events.map((e) => `${e.key} ${e.state} ${e.severity}`);
const FIFTEEN_MIN = 900_000;

describe('StatusApp board', () => {
  it('posts the board in HTML on the first run and stores the reading per probe', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']);
    const run = await t.status.run();
    expect(run).toMatchObject({ action: 'posted', messageId: 101, events: [] });
    const [call] = t.bot.calls;
    expect(call?.params).toMatchObject({ chat_id: CHAT, parse_mode: 'HTML' });
    expect(textOf(call).split('\n')).toEqual(['🟢 <b>Supplier status</b>', '1 ok', '', '<b>OK</b>', 'fake: 100.00 USD', '', '<i>Updated 12:00 UTC, readings 0 min old</i>']);
    const stored = await t.stored();
    expect(stored).toMatchObject({ chatId: CHAT, messageId: 101, alerts: {} });
    expect(stored?.states.fake).toMatchObject({ ok: true, low: false, balance: 'ok', read: 'ok', failRuns: 0, lastReadAt: t.at() });
  });

  it('edits the same message on the next run and shows the age of the reading', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'edited']);
    await t.status.run();
    t.advance(300_000);
    const run = await t.status.run();
    expect(run).toMatchObject({ action: 'edited', messageId: 101, results: [] });
    expect(t.bot.calls[1]?.params).toMatchObject({ chat_id: CHAT, message_id: 101, parse_mode: 'HTML' });
    // The default interval is 15 minutes, so the run 5 minutes later shows the old reading.
    expect(textOf(t.bot.calls[1])).toContain('fake: 100.00 USD');
    expect(textOf(t.bot.calls[1])).toContain('<i>Updated 12:05 UTC, readings 5 min old</i>');
  });

  it('counts an unchanged text as current', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'notModified']);
    await t.status.run();
    expect(await t.status.run()).toMatchObject({ action: 'unchanged', messageId: 101 });
  });

  it('posts a deleted board message again and stores the new id', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'gone'], ['sendMessage', 'sentAgain']).then(['editMessageText', 'edited']);
    await t.status.run();
    expect(await t.status.run()).toMatchObject({ action: 'reposted', messageId: 102 });
    expect((await t.stored())?.messageId).toBe(102);
    await t.status.run();
    expect(t.bot.calls[3]?.params).toMatchObject({ message_id: 102 });
  });

  it('fails the run on another edit error and keeps the stored message', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent']).then(['editMessageText', 'chatNotFound']);
    await t.status.run();
    await expect(t.status.run()).rejects.toMatchObject({ code: 'ops.status.telegram.api', context: { errorCode: 400, description: 'Bad Request: chat not found' } });
    expect((await t.stored())?.messageId).toBe(101);
  });

  it('waits retry_after on a 429 and fails a long wait with ops.status.telegram.rate', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'flood'], ['sendMessage', 'sent']);
    expect(await t.status.run()).toMatchObject({ action: 'posted', messageId: 101 });
    expect(t.sleeps).toEqual([3000]);

    t.bot.then(['editMessageText', 'floodLong']);
    await expect(t.status.run()).rejects.toMatchObject({ code: 'ops.status.telegram.rate', context: { retryAfterMs: 120_000 } });
    expect(t.sleeps).toEqual([3000]);
  });

  it('escapes every value of the board for parse_mode HTML', () => {
    const at = new Date('2026-11-11T12:00:00Z');
    const state = {
      ok: false,
      low: false,
      balance: 'ok' as const,
      read: 'warning' as const,
      failRuns: 0,
      lastReadAt: at.getTime(),
      reading: { ok: false, detail: 'a <b> & "c"', quota: { used: 1, limit: 2, unit: '<GB>' } },
    };
    const text = renderStatus('A & B <ops>', [{ name: 'x<y>', state, floors: { ownFloor: false } }], at);
    expect(text.split('\n')).toEqual([
      '🟠 <b>A &amp; B &lt;ops&gt;</b>',
      '1 warning',
      '',
      '<b>Warning</b>',
      'x&lt;y&gt;: a &lt;b&gt; &amp; &quot;c&quot;, quota 1/2 &lt;GB&gt;',
      '',
      '<i>Updated 12:00 UTC, readings 0 min old</i>',
    ]);
  });

  it('groups failing, low, ok and waiting suppliers in that order under the worst emoji and a line of counts', () => {
    const at = new Date('2026-11-11T12:14:00Z');
    const read = (minAgo: number, s: Partial<ProbeState>): ProbeState => ({
      ok: true,
      low: false,
      balance: 'ok',
      read: 'ok',
      failRuns: 0,
      lastReadAt: at.getTime() - minAgo * 60_000,
      reading: { ok: true, detail: 'token active' },
      ...s,
    });
    const usd = (minor: number) => ({ minor, currency: 'USD' });
    const rows: BoardRow[] = [
      { name: 'runpod', state: read(2, { reading: { ok: true, detail: 'ok', balance: usd(41280) } }), floors: { ownFloor: false } },
      { name: 'neon', state: undefined, floors: { ownFloor: false } },
      { name: 'vast', state: read(5, { low: true, balance: 'warning', reading: { ok: true, detail: 'ok', balance: usd(1820) } }), floors: { warnBelow: 25, ownFloor: false } },
      { name: 'cloudflare', state: read(14, {}), floors: { ownFloor: false } },
      { name: 'gemini', state: read(3, { ok: false, read: 'critical', reading: { ok: false, detail: 'billing off on the project', error: 'ops.status.auth' } }), floors: { ownFloor: false } },
    ];
    expect(renderStatus('Supplier status', rows, at).split('\n')).toEqual([
      '🔴 <b>Supplier status</b>',
      '1 failing, 1 low, 2 ok, 1 waiting',
      '',
      '<b>Failing</b>',
      'gemini: billing off on the project',
      '',
      '<b>Low balance</b>',
      'vast: 18.20 USD, floor 25 USD',
      '',
      '<b>OK</b>',
      'runpod: 412.80 USD',
      'cloudflare: token active',
      '',
      '<b>Not read yet</b>',
      'neon: not read yet',
      '',
      '<i>Updated 12:14 UTC, readings 2 to 14 min old</i>',
    ]);
  });

  it('shows the uptime section after the suppliers with the down targets by name under a red head', async () => {
    const t = await setup();
    const db = t.app.get(DB);
    const batch = new Date(t.at() - 60_000);
    const stale = new Date(t.at() - TARGET_SEEN_MS - 60_000);
    await db.insert(statusTargets).values([
      { name: 'api-production', url: 'https://api.example.test/health', state: 'down', lastBatchAt: batch },
      { name: 'web-production', url: 'https://www.example.test/', state: 'up', lastBatchAt: batch },
      { name: 'docs', url: 'https://docs.example.test/', state: 'unknown', lastBatchAt: batch },
      { name: 'old-site', url: 'https://old.example.test/', state: 'down', lastBatchAt: stale },
    ]);
    t.bot.then(['sendMessage', 'sent']);
    await t.status.run();
    expect(textOf(t.bot.calls[0]).split('\n')).toEqual([
      '🔴 <b>Supplier status</b>',
      '1 ok',
      '',
      '<b>OK</b>',
      'fake: 100.00 USD',
      '',
      '<b>Uptime</b>',
      '1 up, 1 down, 1 waiting',
      'Down: api-production',
      '',
      '<i>Updated 12:00 UTC, readings 0 min old</i>',
    ]);
  });

  it('counts the uptime targets with no name list when none is down', () => {
    const rows: BoardRow[] = [];
    const targets = ['api', 'web', 'docs'].map((name) => ({ name, state: 'up' as const }));
    expect(renderStatus('Supplier status', rows, new Date('2026-11-11T12:00:00Z'), targets).split('\n\n').at(-1)).toBe('<b>Uptime</b>\n3 up, 0 down');
  });

  it('says how to add a supplier check when the board has none', () => {
    expect(renderStatus('Supplier status', [], new Date('2026-11-11T12:00:00Z'))).toBe(
      '⚪ <b>Supplier status</b>\nNo supplier checks are set up. Add a driver under ops.status.drivers or an account under ops.status.accounts.',
    );
  });

  it('posts the board from the last readings to another chat with board()', async () => {
    const t = await setup();
    t.bot.then(['sendMessage', 'sent'], ['sendMessage', 'sentAgain']);
    await t.status.run();
    t.advance(120_000);
    expect(await t.status.board(-1009)).toBe(102);
    expect(t.bot.calls[1]?.params).toMatchObject({ chat_id: '-1009', parse_mode: 'HTML' });
    expect(textOf(t.bot.calls[1])).toContain('<b>OK</b>\nfake: 100.00 USD\n\n<i>Updated 12:02 UTC, readings 2 min old</i>');
    expect((await t.stored())?.messageId).toBe(101);
  });

  it('keeps the token out of every log line, error and cause', async () => {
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
      router: t.router,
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

describe('StatusApp probe events', () => {
  it('fires warning under warnBelow, critical under criticalBelow, and resolves back above', async () => {
    const t = await setup({}, { warnBelow: 50, criticalBelow: 20 });
    const dial = t.dial();
    await t.status.run();
    dial.balance = 40;
    t.advance(FIFTEEN_MIN);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.balance firing warning']);
    expect(textOf(t.bot.calls.at(-1))).toContain('<b>Low balance</b>\nfake: 40.00 USD, floor 50 USD');
    dial.balance = 10;
    t.advance(FIFTEEN_MIN);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.balance firing critical']);
    expect(textOf(t.bot.calls.at(-1))).toContain('<b>Failing</b>\nfake: 10.00 USD, floor 20 USD');
    dial.balance = 80;
    t.advance(FIFTEEN_MIN);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.balance resolved critical']);
    expect(t.router.events.map((e) => e.title)).toEqual(['fake: 40.00 USD is below 50', 'fake: 10.00 USD is below 20', 'fake: balance back to 80.00 USD']);
    expect(t.router.events[0]).toMatchObject({ source: 'probe', labels: { probe: 'fake' } });
  });

  it.each(['ops.status.billing', 'ops.status.auth'])('fires a critical read event at once for %s', async (code) => {
    const t = await setup();
    const dial = t.dial();
    await t.status.run();
    dial.error = code;
    t.advance(FIFTEEN_MIN);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.read firing critical']);
  });

  it('keeps an unavailable supplier at info for two runs and warns on the third', async () => {
    const t = await setup();
    const dial = t.dial();
    await t.status.run();
    dial.error = 'ops.status.unavailable';
    const runs: string[][] = [];
    for (let i = 0; i < 3; i++) {
      t.advance(FIFTEEN_MIN);
      runs.push(brief((await t.status.run()).events));
    }
    expect(runs).toEqual([['probe.fake.read firing info'], [], ['probe.fake.read firing warning']]);
    expect((await t.stored())?.states.fake).toMatchObject({ failRuns: 3, read: 'warning' });
    dial.error = undefined;
    t.advance(FIFTEEN_MIN);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.read resolved warning']);
  });

  it('keeps the old state when the router fails, so the next run sends the change again', async () => {
    const t = await setup({}, { warnBelow: 50 });
    const dial = t.dial();
    await t.status.run();
    dial.balance = 40;
    t.router.fail = true;
    t.advance(FIFTEEN_MIN);
    await expect(t.status.run()).rejects.toMatchObject({ code: 'ops.status.route' });
    expect((await t.stored())?.states.fake).toMatchObject({ balance: 'ok' });
    t.advance(300_000);
    expect(brief((await t.status.run()).events)).toEqual(['probe.fake.balance firing warning']);
  });
});

describe('StatusApp intervals and sweep', () => {
  it('probes an account with a 30 minute interval twice in one hour of 5 minute runs', async () => {
    const t = await setup({}, { intervalMs: 1_800_000 });
    const dial = t.dial();
    for (let i = 0; i < 12; i++) {
      await t.status.run();
      t.advance(300_000);
    }
    expect(dial.calls).toBe(2);
    const run = await t.status.sweep();
    expect(run.results.map((r) => r.supplier)).toEqual(['fake']);
    expect(dial.calls).toBe(3);
  });

  it('answers busy to a sweep while another run holds the claim in the database', async () => {
    const t = await setup();
    const dial = t.dial();
    const store = t.app.get(OPS_STATUS_STORE);
    const until = t.at() + RUN_CLAIM_MS;
    expect(await store.claim(CHAT, RUN_CLAIM, t.at(), until)).toBe(true);
    expect(await t.status.sweep()).toEqual({ action: 'busy', messageId: null, results: [], events: [], routed: [] });
    expect(dial.calls).toBe(0);
    await store.release(CHAT, RUN_CLAIM, until);
    expect((await t.status.sweep()).action).toBe('posted');
    expect(dial.calls).toBe(1);
    expect((await t.stored())?.alerts).toEqual({});
  });

  it('frees a claim that ended without a release', async () => {
    const t = await setup();
    t.dial();
    await t.app.get(OPS_STATUS_STORE).claim(CHAT, RUN_CLAIM, t.at(), t.at() + RUN_CLAIM_MS);
    t.advance(RUN_CLAIM_MS);
    expect((await t.status.run()).action).toBe('posted');
  });
});

describe('StatusApp with the earlier config', () => {
  it('posts the board and warns for a supplier under its opsStatus threshold', async () => {
    const t = await setup({ thresholds: { fake: 150 }, title: 'Ops', cron: '*/10 * * * *' });
    t.bot.then(['sendMessage', 'sent']);
    const run = await t.status.run();
    expect(run).toMatchObject({ action: 'posted', messageId: 101 });
    expect(textOf(t.bot.calls[0]).split('\n')).toEqual(['🟠 <b>Ops</b>', '1 low', '', '<b>Low balance</b>', 'fake: 100.00 USD, floor 150 USD', '', '<i>Updated 12:00 UTC, readings 0 min old</i>']);
    expect(brief(run.events)).toEqual(['probe.fake.balance firing warning']);
  });

  it('reads a stored row of the older shape and probes it on the next run', async () => {
    const t = await setup();
    await t.app.get(OPS_STATUS_STORE).save({ chatId: CHAT, messageId: 101, states: { fake: { ok: false, low: false } }, alerts: { 'fake.probe.fail': 1 } });
    t.bot.then(['editMessageText', 'edited']);
    const run = await t.status.run();
    expect(run.results.map((r) => r.supplier)).toEqual(['fake']);
    expect(brief(run.events)).toEqual(['probe.fake.read resolved warning']);
    expect((await t.stored())?.alerts).toEqual({});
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
  ])('fails boot with a BootError that names a missing or bad key (%#)', async (cfg, key) => {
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
