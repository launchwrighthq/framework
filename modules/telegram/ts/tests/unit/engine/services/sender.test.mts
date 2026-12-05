// A 429 pauses that chat for retry_after and sends the same message again; it is
// never dropped. Other chats go on. The limits hold: 1 msg/s per chat, 29 msg/s per bot.
import { jsonLogger } from '@launchwrighthq/kernel';
import { fakeTimers } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotApi } from '../../../../src/engine/services/api.mts';
import { TelegramApiError } from '../../../../src/engine/services/errors.mts';
import { Sender } from '../../../../src/engine/services/sender.mts';
import { FakeRateGate } from '../../../../src/drivers/rate-gate/fake.mts';
import { FAKE_API_URL, FakeBotApi } from '../../../../src/testing/index.mts';

const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function setup(onBlocked?: (botId: number, chatId: number | string) => Promise<void>) {
  const fake = new FakeBotApi();
  fake.now = () => Date.now();
  const gate = new FakeRateGate();
  const sender = new Sender({ gate: () => gate, ...(onBlocked ? { onBlocked } : {}) });
  const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
  return { fake, gate, sender, api };
}

describe('Sender', () => {
  beforeEach(() => {
    fakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('pauses the chat for retry_after on a 429, then sends the same message once more', async () => {
    const { fake, gate, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 429, description: 'Too Many Requests: retry after 3', parameters: { retry_after: 3 } }, { match: (p) => p.chat_id === 501 });
    const a = sender.sendMessage(api, 501, 'hello A');
    const b = sender.sendMessage(api, 502, 'hello B');
    await vi.advanceTimersByTimeAsync(100);
    // Chat B is not paused: it went out at once.
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 502)).toHaveLength(1);
    await expect(b).resolves.toMatchObject({ chat: { id: 502 } });
    // Chat A waits the whole pause.
    await vi.advanceTimersByTimeAsync(2800);
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 501)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(300);
    const msg = await a;
    expect(msg).toMatchObject({ chat: { id: 501 }, text: 'hello A' });
    const callsA = fake.calls.filter((c) => c.method === 'sendMessage' && c.params.chat_id === 501);
    expect(callsA).toHaveLength(2);
    expect(callsA.map((c) => c.params.text)).toEqual(['hello A', 'hello A']);
    expect((callsA[1]?.at as number) - (callsA[0]?.at as number)).toBeGreaterThanOrEqual(3000);
    expect(gate.pauses).toEqual([{ key: 'chat:111111:501', untilMs: 1_000_000 + 3000 }]);
  });

  it('keeps sending through repeated 429s, so no message is dropped', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 429, parameters: { retry_after: 1 } }, { times: 5 });
    const p = sender.sendMessage(api, 7, 'persistent');
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(p).resolves.toMatchObject({ text: 'persistent' });
    expect(fake.callsOf('sendMessage')).toHaveLength(6);
  });

  it('pauses the whole bot when the send asks for it (a broadcast)', async () => {
    const { fake, gate, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 429, parameters: { retry_after: 2 } }, { match: (p) => p.chat_id === 1 });
    const one = sender.send(api, 'sendMessage', { chat_id: 1, text: 'x' }, { pause: 'bot' });
    await vi.advanceTimersByTimeAsync(50);
    const two = sender.send(api, 'sendMessage', { chat_id: 2, text: 'y' }, { pause: 'bot' });
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 2)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all([one, two]);
    expect(gate.pauses[0]).toEqual({ key: 'bot:111111', untilMs: 1_000_000 + 2000 });
    expect(fake.callsOf('sendMessage').filter((p) => p.chat_id === 2)).toHaveLength(1);
  });

  it('pauses and retries a flood-wait under the cap', async () => {
    const fake = new FakeBotApi();
    fake.now = () => Date.now();
    const gate = new FakeRateGate();
    const sender = new Sender({ gate: () => gate, limits: { floodCapSec: 5 } });
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    fake.fail('sendMessage', { error_code: 429, parameters: { retry_after: 3 } });
    const p = sender.sendMessage(api, 9, 'x');
    await vi.advanceTimersByTimeAsync(4000);
    await expect(p).resolves.toMatchObject({ text: 'x' });
    expect(gate.pauses).toEqual([{ key: 'chat:111111:9', untilMs: 1_000_000 + 3000 }]);
    expect(fake.callsOf('sendMessage')).toHaveLength(2);
  });

  it('rethrows a flood-wait over the cap and does not pause the chat', async () => {
    const lines: string[] = [];
    const fake = new FakeBotApi();
    const gate = new FakeRateGate();
    const sender = new Sender({ gate: () => gate, limits: { floodCapSec: 5 }, log: jsonLogger({ write: (l: string) => void lines.push(l) }) });
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    fake.fail('sendMessage', { error_code: 429, description: 'Too Many Requests: retry after 600', parameters: { retry_after: 600 } });
    const p = sender.sendMessage(api, 9, 'x').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    const error = await p;
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error).toMatchObject({ code: 'telegram.api.rate_limited', retryAfterMs: 600_000 });
    expect(gate.pauses).toEqual([]);
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(lines.filter((l) => l.includes('telegram.transport.flood_capped'))).toHaveLength(1);
  });

  it('sends at most one message per second to one chat', async () => {
    const { fake, sender, api } = setup();
    fake.now = () => Date.now();
    const sends = [1, 2, 3].map((n) => sender.sendMessage(api, 33, `m${n}`));
    await vi.advanceTimersByTimeAsync(2500);
    await Promise.all(sends);
    const at = fake.calls.map((c) => c.at as number);
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(1000);
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(1000);
  });

  it('sends at most 29 messages per second per bot', async () => {
    const { fake, sender, api } = setup();
    const sends = Array.from({ length: 60 }, (_, i) => sender.sendMessage(api, 10_000 + i, 'x'));
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all(sends);
    const windows = new Map<number, number>();
    for (const c of fake.calls) windows.set(Math.floor((c.at as number) / 1000), (windows.get(Math.floor((c.at as number) / 1000)) ?? 0) + 1);
    expect(Math.max(...windows.values())).toBeLessThanOrEqual(29);
    expect(fake.calls).toHaveLength(60);
  });

  it('retries a 5xx with backoff, then gives the error to the caller', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 502, description: 'Bad Gateway' }, { times: 10 });
    const p = sender.sendMessage(api, 5, 'x').then(
      () => 'sent',
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(20_000);
    const error = await p;
    expect(error).toBeInstanceOf(TelegramApiError);
    expect((error as TelegramApiError).classification).toEqual({ kind: 'retry', reason: 'server' });
    expect(fake.callsOf('sendMessage')).toHaveLength(4);
  });

  it('does not send a message again after a reset that came after the connect', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', 'reset');
    const p = sender.sendMessage(api, 5, 'x').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await p).toMatchObject({ code: 'telegram.api.maybe_sent' });
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
  });

  it('sends a message again when the connection never opened', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', 'not_connected');
    const p = sender.sendMessage(api, 5, 'x');
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toMatchObject({ message_id: expect.any(Number) });
    expect(fake.callsOf('sendMessage')).toHaveLength(2);
  });

  it('calls a method that posts nothing again after a reset', async () => {
    const { fake, sender, api } = setup();
    fake.fail('editMessageText', 'reset');
    const p = sender.send(api, 'editMessageText', { chat_id: 5, message_id: 1, text: 'x' });
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toBeDefined();
    expect(fake.callsOf('editMessageText')).toHaveLength(2);
  });

  it('deliver gives permanent maybe_sent for a send that may have reached Telegram', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', 'reset');
    const p = sender.deliver(api, 'sendMessage', { chat_id: 1, text: 'x' });
    await vi.advanceTimersByTimeAsync(10);
    expect(await p).toEqual({ status: 'permanent', reason: 'maybe_sent' });
  });

  it('sends again to the new chat id after a group became a supergroup', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 400, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -100123 } });
    const p = sender.sendMessage(api, -55, 'moved');
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(p).resolves.toMatchObject({ chat: { id: -100123 } });
  });

  it('reports a blocked chat and gives the error to the caller', async () => {
    const blocked: Array<[number, number | string]> = [];
    const { fake, sender, api } = setup(async (botId, chatId) => {
      blocked.push([botId, chatId]);
    });
    fake.fail('sendMessage', { error_code: 403, description: 'Forbidden: bot was blocked by the user' });
    const p = sender.sendMessage(api, 77, 'x').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    expect(await p).toMatchObject({ code: 'telegram.api.blocked' });
    expect(blocked).toEqual([[111111, 77]]);
  });

  it('deliver gives a result, never a Bot API error', async () => {
    const { fake, sender, api } = setup();
    fake.fail('sendMessage', { error_code: 400, description: 'Bad Request: chat not found' });
    const missing = sender.deliver(api, 'sendMessage', { chat_id: 1, text: 'x' });
    await vi.advanceTimersByTimeAsync(10);
    expect(await missing).toEqual({ status: 'permanent', reason: 'not_found' });
    const ok = sender.deliver(api, 'sendMessage', { chat_id: 2, text: 'x' });
    await vi.advanceTimersByTimeAsync(100);
    expect(await ok).toMatchObject({ status: 'ok', messageId: expect.any(Number) });
  });
});
