import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type EmailMessage, type WorkerModule, workersEntry } from '@launchwrighthq/edge/app';
import type { Logger } from '@launchwrighthq/kernel';
import type { ProviderFetchInit } from '@launchwrighthq/kernel/fetch';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { lwSignature } from '@launchwrighthq/webhooks';
import { describe, expect, it } from 'vitest';
import { createStatusWorker, readWorkerEnv } from '../../../../src/status/services/edge-worker.mts';
import { WATCH_KEY } from '../../../../src/status/services/edge-watch.mts';
import { MAIL_PATH, mailPostSchema, UPTIME_PATH, uptimeBatchSchema } from '../../../../src/status/services/wire.mts';

const APP = 'https://status.example.test';
const SECRET = 'test-edge-secret-0123456789abcdef';
const TOKEN = '123456:TEST-bot-token';
const CHAT = '-1002003004';
const MAIL_FIXTURE = fileURLToPath(new URL('../../../../../fixtures/mail/alert-html-only.eml', import.meta.url));
const MINUTE = 60_000;
const T0 = Date.parse('2026-12-13T10:00:00Z');

interface Call {
  url: string;
  init: ProviderFetchInit;
}

/** A fetch that answers by URL: the status app health and posts, the targets and the Bot API. */
function fakeNet(state: { appUp: boolean; telegramUp: boolean }) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: ProviderFetchInit): Promise<Response> => {
    calls.push({ url, init });
    if (url.startsWith('https://api.telegram.org/')) return state.telegramUp ? Response.json({ ok: true, result: { message_id: calls.length } }) : new Response('Bad Gateway', { status: 502 });
    if (url.startsWith(APP)) return state.appUp ? new Response(url.endsWith('/health') ? 'ok' : '{}', { status: url.endsWith('/health') ? 200 : 202 }) : new Response('down', { status: 503 });
    if (url === 'https://api.example.test/health') return new Response('{"status":"ok"}');
    if (url === 'https://web.example.test/') return new Response('maintenance', { status: 503 });
    throw new TypeError(`no route for ${url}`);
  };
  const sent = () => calls.filter((c) => c.url.includes('/sendMessage')).map((c) => (JSON.parse(String(c.init.body)) as { chat_id: string; text: string; parse_mode: string }));
  return { calls, fetch, sent };
}

/** A Workers KV binding in memory that counts each write and delete. */
function fakeKv() {
  const data = new Map<string, string>();
  let writes = 0;
  return {
    data,
    writes: () => writes,
    async get(key: string) {
      return data.get(key) ?? null;
    },
    async put(key: string, value: string) {
      writes += 1;
      data.set(key, value);
    },
    async delete(key: string) {
      writes += 1;
      data.delete(key);
    },
  };
}

const silent: Logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } };

function setup(state = { appUp: true, telegramUp: true }) {
  const clock = fakeClock('2026-12-13T10:00:00Z');
  const net = fakeNet(state);
  const kv = fakeKv();
  const worker = workersEntry(createStatusWorker({ fetch: net.fetch, clock, logger: silent })) as Required<WorkerModule>;
  const env = {
    STATUS_APP_URL: `${APP}/`,
    STATUS_TARGETS: JSON.stringify([
      { name: 'api-prod', url: 'https://api.example.test/health', body: '"ok"' },
      { name: 'web-prod', url: 'https://web.example.test/' },
    ]),
    STATUS_EDGE_SECRET: SECRET,
    STATUS_BOT_TOKEN: TOKEN,
    STATUS_HOME_CHAT_ID: CHAT,
    STATUS_KV: kv,
  };
  const minute = async (n: number) => worker.scheduled({ cron: '* * * * *', scheduledTime: T0 + n * MINUTE }, env);
  return { clock, net, kv, worker, env, state, minute };
}

function rawMessage(text: string, rejects: string[]): EmailMessage {
  return {
    from: 'bounce@monitor.example.test',
    to: 'alerts@alerts.example.test',
    headers: new Headers(),
    raw: new Blob([text]).stream(),
    rawSize: text.length,
    setReject: (reason) => rejects.push(reason),
  };
}

describe('the status Worker cron', () => {
  it('sends one Bot API message on the third failed minute and one recovery message after', async () => {
    const t = setup();
    t.state.appUp = false;
    const sentAfter: number[] = [];
    for (let n = 0; n < 5; n++) {
      await t.minute(n);
      sentAfter.push(t.net.sent().length);
    }
    t.state.appUp = true;
    await t.minute(5);
    await t.minute(6);
    expect(sentAfter).toEqual([0, 0, 1, 1, 1]);
    const sent = t.net.sent();
    expect(sent.map((m) => [m.chat_id, m.parse_mode])).toEqual([
      [CHAT, 'HTML'],
      [CHAT, 'HTML'],
    ]);
    expect(sent.map((m) => m.text)).toEqual([
      '🔴 <b>CRITICAL</b>  #statusapp\n<b>The status app is down</b>\n\nNo answer from status.example.test on GET /health for 3 min.\n\n<i>Sent by the edge Worker.</i>',
      '✅ <b>RESOLVED</b>  #statusapp\n<b>The status app is up</b>\n\nstatus.example.test answers GET /health again. It was down for 5 min.\n\n<i>Sent by the edge Worker.</i>',
    ]);
    expect(sent.map((m) => m.text).join('\n')).not.toContain(TOKEN);
    // A run start, the alert and the recovery: the failed minutes between them write nothing.
    expect(t.kv.writes()).toBe(3);
    expect(t.kv.data.has(WATCH_KEY)).toBe(false);
  });

  it('resets the failed minutes when the app answers before the third minute', async () => {
    const t = setup();
    for (const [n, up] of [[0, false], [1, false], [2, true], [3, false], [4, false], [5, true]] as const) {
      t.state.appUp = up;
      await t.minute(n);
    }
    expect(t.net.sent()).toEqual([]);
    expect(t.kv.writes()).toBe(4);
  });

  it('posts one signed uptime batch that the webhooks receiver verifies', async () => {
    const t = setup();
    await t.minute(0);
    const post = t.net.calls.find((c) => c.url === `${APP}${UPTIME_PATH}`);
    if (post === undefined) throw new Error('the Worker posted no uptime batch');
    const body = new TextEncoder().encode(String(post.init.body));
    const verify = lwSignature(SECRET).verify({ body, headers: new Headers(post.init.headers), nowSec: T0 / 1000 });
    expect(verify).toMatchObject({ ok: true });
    const batch = uptimeBatchSchema.parse(JSON.parse(String(post.init.body)));
    expect(batch.at).toBe('2026-12-13T10:00:00.000Z');
    expect(batch.results.map((r) => [r.name, r.ok, r.status, r.error])).toEqual([
      ['api-prod', true, 200, undefined],
      ['web-prod', false, 503, 'status 503, expected 200'],
    ]);
    const other = lwSignature('another-secret-0123456789abcdef').verify({ body, headers: new Headers(post.init.headers), nowSec: T0 / 1000 });
    expect(other).toMatchObject({ ok: false, reason: 'signature' });
  });

  it('refuses an env without the secrets and names the keys, never a value', () => {
    expect(() => readWorkerEnv({ STATUS_APP_URL: APP, STATUS_BOT_TOKEN: TOKEN })).toThrow(
      expect.objectContaining({ code: 'ops.status.edge.env', context: { keys: ['STATUS_EDGE_SECRET', 'STATUS_HOME_CHAT_ID', 'STATUS_KV'] } }),
    );
  });
});

describe('the status Worker email handler', () => {
  const eml = readFileSync(MAIL_FIXTURE, 'utf8');

  it('posts an HTML-only alert mail to the status app as text with its links', async () => {
    const t = setup();
    const rejects: string[] = [];
    await t.worker.email(rawMessage(eml, rejects), t.env);
    const post = t.net.calls.find((c) => c.url === `${APP}${MAIL_PATH}`);
    if (post === undefined) throw new Error('the Worker posted no mail');
    expect(lwSignature(SECRET).verify({ body: new TextEncoder().encode(String(post.init.body)), headers: new Headers(post.init.headers), nowSec: Math.floor(t.clock.now() / 1000) })).toMatchObject({ ok: true });
    expect(mailPostSchema.parse(JSON.parse(String(post.init.body)))).toEqual({
      from: 'alertmanager@monitor.example.test',
      to: 'alerts@alerts.example.test',
      subject: '[FIRING:1] EndpointDown api-prod (critical) état',
      text: [
        '[FIRING:1] EndpointDown',
        'Labels: alertname=EndpointDown, instance=https://api.example.test/health, severity=critical',
        'Summary: api-prod does not answer & returns 502 for 5 minutes',
        'Source (https://vmalert.example.test/vmalert/alert?group_id=7&alert_id=42) | https://alertmanager.example.test/#/alerts?receiver=email',
        'Sent by Alertmanager',
      ].join('\n'),
      date: '2026-12-13T09:41:05.000Z',
      messageId: '<1765618865.7311742@monitor.example.test>',
    });
    expect(t.net.sent()).toEqual([]);
    expect(rejects).toEqual([]);
  });

  it('sends the mail straight to the home chat as a warning when the status app is down', async () => {
    const t = setup({ appUp: false, telegramUp: true });
    const rejects: string[] = [];
    await t.worker.email(rawMessage(eml, rejects), t.env);
    const sent = t.net.sent();
    expect(sent.map((m) => m.chat_id)).toEqual([CHAT]);
    expect(sent[0]?.parse_mode).toBe('HTML');
    expect(sent[0]?.text.split('\n').slice(0, 5)).toEqual([
      '🟠 <b>WARNING</b>  #mail',
      '<b>[FIRING:1] EndpointDown api-prod (critical) état</b>',
      'From alertmanager@monitor.example.test',
      '',
      '<blockquote expandable>[FIRING:1] EndpointDown',
    ]);
    expect(sent[0]?.text).toContain('Summary: api-prod does not answer &amp; returns 502 for 5 minutes');
    expect(sent[0]?.text).toContain('Source (https://vmalert.example.test/vmalert/alert?group_id=7&amp;alert_id=42)');
    expect(sent[0]?.text.split('\n').slice(-3)).toEqual(['Sent by Alertmanager</blockquote>', '', '<i>Sent by the edge Worker: the status app did not take this mail.</i>']);
    expect(rejects).toEqual([]);
  });

  it('bounces the mail with a reason that says it did not arrive when the status app and Telegram are both down', async () => {
    const t = setup({ appUp: false, telegramUp: false });
    const rejects: string[] = [];
    await t.worker.email(rawMessage(eml, rejects), t.env);
    expect(rejects).toEqual(['This alert did not reach the status app or Telegram. The alert relay did not keep it.']);
  });

  it('cuts the subject to 300 and the text to 1500 characters', async () => {
    const t = setup();
    const long = ['From: a@x.test', 'To: alerts@alerts.example.test', `Subject: ${'s'.repeat(400)}`, 'Message-Id: <long@x.test>', 'Content-Type: text/plain', '', 't'.repeat(2000), ''].join('\r\n');
    await t.worker.email(rawMessage(long, []), t.env);
    const post = mailPostSchema.parse(JSON.parse(String(t.net.calls.find((c) => c.url === `${APP}${MAIL_PATH}`)?.init.body)));
    expect([post.subject.length, post.text.length]).toEqual([300, 1500]);
  });
});
