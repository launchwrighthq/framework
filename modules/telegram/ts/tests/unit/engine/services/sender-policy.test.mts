// The send gate with named policies of the `ratelimit` module (RATE_POLICIES of `http`):
// `telegram.send` keyed by `bot` and `telegram.send.chat` keyed by `bot` and `chat` give the slots.
// The rate gate keeps the pause of a 429. Without a policy, the gate gives the slots as before.
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { httpProvider, RATE_POLICIES, type RatePolicies, type RateSubject } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { fakeTimers } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRateGate } from '../../../../src/drivers/rate-gate/fake.mts';
import { BotApi } from '../../../../src/engine/services/api.mts';
import { Sender } from '../../../../src/engine/services/sender.mts';
import { TELEGRAM_SENDER, telegramProvider } from '../../../../src/index.mts';
import { createTelegramTables, FAKE_API_URL, FakeBotApi } from '../../../../src/testing/index.mts';
import { BOT_A, MASTER } from '../../../support/harness.mts';

const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** RATE_POLICIES with a fixed window of 1 s per policy name and subject. It records each take. */
function policies(limits: Record<string, number>, takes: string[]): RatePolicies {
  const counts = new Map<string, number>();
  const answer = (name: string, subject: RateSubject, take: boolean) => {
    const now = Date.now();
    const window = Math.floor(now / 1000);
    const key = `${name}|${JSON.stringify(subject)}|${window}`;
    const used = counts.get(key) ?? 0;
    const limit = limits[name] as number;
    const ok = used < limit;
    if (ok && take) counts.set(key, used + 1);
    const resetAt = (window + 1) * 1000;
    return { ok, policy: name, limit, remaining: limit - (ok && take ? used + 1 : used), resetAt, retryAfterMs: ok ? 0 : resetAt - now };
  };
  return {
    has: (name) => Object.hasOwn(limits, name),
    async take(name, subject) {
      takes.push(`${name} ${JSON.stringify(subject)}`);
      return answer(name, subject, true);
    },
    async peek(name, subject) {
      return answer(name, subject, false);
    },
    route: () => {
      throw new Error('not used');
    },
  };
}

function setup(limits: Record<string, number> | undefined) {
  const fake = new FakeBotApi();
  fake.now = () => Date.now();
  const gate = new FakeRateGate();
  const takes: string[] = [];
  const bound = limits === undefined ? undefined : policies(limits, takes);
  const sender = new Sender({ gate: () => gate, policies: () => bound });
  const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
  return { fake, gate, sender, api, takes };
}

/** The most calls in one aligned second. */
function perSecond(fake: FakeBotApi, chatId?: number): number {
  const counts = new Map<number, number>();
  for (const c of fake.calls) {
    if (chatId !== undefined && c.params.chat_id !== chatId) continue;
    const s = Math.floor((c.at as number) / 1000);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return Math.max(...counts.values());
}

describe('Sender with ratelimit policies', () => {
  beforeEach(() => {
    fakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('takes the bot slot from telegram.send keyed by bot, in place of the gate limit', async () => {
    const { fake, sender, api, takes } = setup({ 'telegram.send': 40 });
    const sends = Array.from({ length: 60 }, (_, i) => sender.sendMessage(api, 20_000 + i, 'x'));
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all(sends);
    expect(fake.calls).toHaveLength(60);
    // 40 in the first second: above the gate's 29, at the policy's 40.
    expect(perSecond(fake)).toBe(40);
    expect(takes).toContain('telegram.send {"bot":"111111"}');
    expect(takes.some((t) => t.startsWith('telegram.send.chat'))).toBe(false);
  });

  it('takes the chat slot from telegram.send.chat keyed by bot and chat when it is bound', async () => {
    const { fake, sender, api, takes } = setup({ 'telegram.send.chat': 3 });
    const sends = [1, 2, 3, 4].map((n) => sender.sendMessage(api, 44, `m${n}`));
    await vi.advanceTimersByTimeAsync(2500);
    await Promise.all(sends);
    expect(perSecond(fake, 44)).toBe(3);
    expect(fake.calls).toHaveLength(4);
    expect(takes).toContain('telegram.send.chat {"bot":"111111","chat":"44"}');
    // Without telegram.send, the gate gives the bot slot.
    expect(takes.some((t) => t.startsWith('telegram.send {'))).toBe(false);
  });

  it('honours retry_after of a 429 while a policy gives the slots', async () => {
    const { fake, gate, sender, api } = setup({ 'telegram.send': 100, 'telegram.send.chat': 100 });
    fake.fail('sendMessage', { error_code: 429, description: 'Too Many Requests: retry after 3', parameters: { retry_after: 3 } }, { match: (p) => p.chat_id === 501 });
    const a = sender.sendMessage(api, 501, 'hello A');
    const b = sender.sendMessage(api, 502, 'hello B');
    await vi.advanceTimersByTimeAsync(100);
    await expect(b).resolves.toMatchObject({ chat: { id: 502 } });
    // The policy has room, but the chat waits the whole pause.
    await vi.advanceTimersByTimeAsync(2800);
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 501)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(300);
    await expect(a).resolves.toMatchObject({ chat: { id: 501 }, text: 'hello A' });
    const callsA = fake.calls.filter((c) => c.method === 'sendMessage' && c.params.chat_id === 501);
    expect(callsA).toHaveLength(2);
    expect((callsA[1]?.at as number) - (callsA[0]?.at as number)).toBeGreaterThanOrEqual(3000);
    expect(gate.pauses).toEqual([{ key: 'chat:111111:501', untilMs: 1_000_000 + 3000 }]);
  });

  it('honours a bot pause of a broadcast while telegram.send gives the slots', async () => {
    const { fake, gate, sender, api } = setup({ 'telegram.send': 100 });
    fake.fail('sendMessage', { error_code: 429, parameters: { retry_after: 2 } }, { match: (p) => p.chat_id === 1 });
    const one = sender.send(api, 'sendMessage', { chat_id: 1, text: 'x' }, { pause: 'bot' });
    await vi.advanceTimersByTimeAsync(50);
    const two = sender.send(api, 'sendMessage', { chat_id: 2, text: 'y' }, { pause: 'bot' });
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 2)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all([one, two]);
    expect(gate.pauses[0]).toEqual({ key: 'bot:111111', untilMs: 1_000_000 + 2000 });
  });

  it('keeps the gate limits when RATE_POLICIES has no telegram policy', async () => {
    const { fake, sender, api, takes } = setup({ 'api.default': 1 });
    const sends = Array.from({ length: 60 }, (_, i) => sender.sendMessage(api, 30_000 + i, 'x'));
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all(sends);
    expect(fake.calls).toHaveLength(60);
    expect(perSecond(fake)).toBeLessThanOrEqual(29);
    expect(takes).toEqual([]);
  });

  it('keeps the gate limits without the ratelimit module', async () => {
    const { fake, sender, api } = setup(undefined);
    const sends = [1, 2, 3].map((n) => sender.sendMessage(api, 33, `m${n}`));
    await vi.advanceTimersByTimeAsync(2500);
    await Promise.all(sends);
    expect(perSecond(fake, 33)).toBe(1);
  });

  it('keeps paidPerSec of the gate for a paid send', async () => {
    const { fake, sender, api, takes } = setup({ 'telegram.send': 1 });
    const sends = Array.from({ length: 5 }, (_, i) => sender.send(api, 'sendMessage', { chat_id: 40_000 + i, text: 'x' }, { paid: true }));
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all(sends);
    expect(perSecond(fake)).toBe(5);
    expect(takes).toEqual([]);
  });
});

describe('telegramProvider with RATE_POLICIES', () => {
  const open: App[] = [];
  afterEach(async () => {
    for (const app of open.splice(0)) await app.shutdown();
  });

  it('reads RATE_POLICIES at send time', async () => {
    const app = createApp({
      providers: [dbProvider, cacheProvider, httpProvider, queueProvider, i18nProvider, telegramProvider],
      config: { db: { driver: 'pglite' }, queue: { default: 'fake' }, i18n: { locales: ['en'] }, telegram: { apiUrl: FAKE_API_URL, webhook: { secret: MASTER }, bots: { brand: { token: BOT_A.token } }, dedupe: 'memory' } },
      logger: jsonLogger({ write: () => undefined }),
    });
    open.push(app);
    await app.boot();
    await createTelegramTables(app.get(DB));
    const takes: string[] = [];
    app.instance(RATE_POLICIES, policies({ 'telegram.send': 10 }, takes));
    const fake = new FakeBotApi();
    const api = new BotApi({ token: BOT_A.token, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    await app.get(TELEGRAM_SENDER).sendMessage(api, 9, 'hi');
    expect(takes).toEqual([`telegram.send {"bot":"${BOT_A.id}"}`]);
  });
});
