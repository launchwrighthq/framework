// A webhook update id seen twice is processed once. Also: the secret per bot is
// HMAC(master, botId) compared in constant time, and the answer comes before the handler runs.
import { createHmac } from 'node:crypto';
import type { HandlerArgs } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { defineFeature } from '../../../src/engine/services/feature.mts';
import { DEFAULT_WEBHOOK_MAX_IN_FLIGHT } from '../../../src/engine/services/runtime.mts';
import { checkWebhookSecret, DbInboundDedupe, webhookSecret } from '../../../src/engine/services/transport.mts';
import { receiveUpdate } from '../../../src/http/webhook.mts';
import { createTelegramTestDb, makeUpdate } from '../../../src/testing/index.mts';
import { BOT_A, BOT_B, harness, MASTER } from '../../support/harness.mts';

function counter() {
  const seen: number[] = [];
  const feature = defineFeature({
    name: 'count',
    messages: [
      {
        priority: 10,
        run: (ctx) => {
          seen.push(ctx.update.update_id);
        },
      },
    ],
  });
  return { seen, feature };
}

describe('webhook secret', () => {
  it('is hex HMAC-SHA256 of the bot id with the master secret', () => {
    expect(webhookSecret(MASTER, BOT_A.id)).toBe(createHmac('sha256', MASTER).update(String(BOT_A.id)).digest('hex'));
    expect(webhookSecret(MASTER, BOT_A.id)).toMatch(/^[0-9a-f]{64}$/);
    expect(webhookSecret(MASTER, BOT_A.id)).not.toBe(webhookSecret(MASTER, BOT_B.id));
  });

  it('refuses a short master secret', () => {
    expect(() => webhookSecret('short', 1)).toThrow(/32 characters/);
  });

  it('accepts only the secret of the same bot', () => {
    const secretA = webhookSecret(MASTER, BOT_A.id);
    expect(checkWebhookSecret(MASTER, BOT_A.id, secretA)).toBe(true);
    expect(checkWebhookSecret(MASTER, BOT_B.id, secretA)).toBe(false);
    expect(checkWebhookSecret(MASTER, BOT_A.id, null)).toBe(false);
    expect(checkWebhookSecret(MASTER, BOT_A.id, secretA.slice(1))).toBe(false);
  });
});

describe('receiveWebhook', () => {
  it('answers 401 for a wrong or missing secret, 404 for an unknown bot, 400 for a bad body', async () => {
    const h = harness();
    const good = webhookSecret(MASTER, BOT_A.id);
    const body = JSON.stringify(makeUpdate.message('hi'));
    expect(await h.runtime.receiveWebhook(String(BOT_A.id), null, body)).toMatchObject({ status: 401 });
    expect(await h.runtime.receiveWebhook(String(BOT_A.id), webhookSecret(MASTER, BOT_B.id), body)).toMatchObject({ status: 401 });
    expect(await h.runtime.receiveWebhook('abc', good, body)).toMatchObject({ status: 401 });
    expect(await h.runtime.receiveWebhook('333', webhookSecret(MASTER, 333), body)).toMatchObject({ status: 404 });
    expect(await h.runtime.receiveWebhook(String(BOT_A.id), good, '{not json')).toMatchObject({ status: 400, body: { error: 'json' } });
    expect(await h.runtime.receiveWebhook(String(BOT_A.id), good, '{"message":{}}')).toMatchObject({ status: 400, body: { error: 'update_id' } });
  });

  it('processes an update id seen twice once (memory dedupe)', async () => {
    const { seen, feature } = counter();
    const h = harness({ features: [feature] });
    const secret = webhookSecret(MASTER, BOT_A.id);
    const body = JSON.stringify(makeUpdate.message('hello', { updateId: 5001 }));
    const first = await h.runtime.receiveWebhook(String(BOT_A.id), secret, body);
    const second = await h.runtime.receiveWebhook(String(BOT_A.id), secret, body);
    await h.runtime.drain();
    expect(first).toEqual({ status: 200, body: { ok: true } });
    expect(second).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(seen).toEqual([5001]);
  });

  it('processes an update id seen twice once across two runtimes on one database (queue_inbound)', async () => {
    const db = await createTelegramTestDb();
    try {
      const { seen, feature } = counter();
      const dedupe = new DbInboundDedupe(() => db);
      const one = harness({ features: [feature], dedupe });
      const two = harness({ features: [feature], dedupe: new DbInboundDedupe(() => db) });
      const secret = webhookSecret(MASTER, BOT_A.id);
      const body = JSON.stringify(makeUpdate.message('hello', { updateId: 7001 }));
      const answers = await Promise.all([
        one.runtime.receiveWebhook(String(BOT_A.id), secret, body),
        two.runtime.receiveWebhook(String(BOT_A.id), secret, body),
        one.runtime.receiveWebhook(String(BOT_A.id), secret, body),
      ]);
      await Promise.all([one.runtime.drain(), two.runtime.drain()]);
      expect(answers.filter((a) => a.body.duplicate === true)).toHaveLength(2);
      expect(seen).toEqual([7001]);
      // The same update id of another bot is another update.
      const otherBot = await one.runtime.receiveWebhook(String(BOT_B.id), webhookSecret(MASTER, BOT_B.id), body);
      await one.runtime.drain();
      expect(otherBot.body.duplicate).toBeUndefined();
      expect(seen).toEqual([7001, 7001]);
    } finally {
      await db.close();
    }
  });

  it('answers before the handler finishes (ack then process)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const done: string[] = [];
    const slow = defineFeature({
      name: 'slow',
      messages: [
        {
          priority: 1,
          run: async () => {
            await gate;
            done.push('handled');
          },
        },
      ],
    });
    const h = harness({ features: [slow] });
    const answer = await h.runtime.receiveWebhook(String(BOT_A.id), webhookSecret(MASTER, BOT_A.id), JSON.stringify(makeUpdate.message('x')));
    expect(answer.status).toBe(200);
    expect(done).toEqual([]);
    release();
    await h.runtime.drain();
    expect(done).toEqual(['handled']);
  });

  it('logs a failed handler with the update id and keeps answering', async () => {
    const lines: Array<[string, Record<string, unknown>]> = [];
    const failing = defineFeature({
      name: 'boom',
      messages: [
        {
          priority: 1,
          run: () => {
            throw new Error('handler bug');
          },
        },
      ],
    });
    const h = harness({ features: [failing] });
    (h.runtime as unknown as { deps: { log: unknown } }).deps.log = {
      error: (msg: string, fields: Record<string, unknown>) => lines.push([msg, fields]),
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
    };
    const answer = await h.runtime.receiveWebhook(String(BOT_A.id), webhookSecret(MASTER, BOT_A.id), JSON.stringify(makeUpdate.message('x', { updateId: 9 })));
    await h.runtime.drain();
    expect(answer.status).toBe(200);
    expect(lines).toEqual([['telegram.update.failed', expect.objectContaining({ botId: BOT_A.id, updateId: 9, error: 'Error: handler bug' })]]);
  });
});

/** A feature whose handler waits until the test opens the gate, so every started update stays in flight. */
function gated(): { feature: ReturnType<typeof defineFeature>; started: number[]; open: () => void } {
  let open!: () => void;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  const started: number[] = [];
  const feature = defineFeature({
    name: 'gated',
    messages: [
      {
        priority: 1,
        run: async (ctx) => {
          started.push(ctx.update.update_id);
          await gate;
        },
      },
    ],
  });
  return { feature, started, open };
}

describe('receiveWebhook under a burst', () => {
  it('runs 32 of 100 updates and answers 503 with a retry after 1 s to the rest', async () => {
    const { feature, started, open } = gated();
    const h = harness({ features: [feature] });
    const secret = webhookSecret(MASTER, BOT_A.id);
    const answers = await Promise.all(
      Array.from({ length: 100 }, (_, i) => h.runtime.receiveWebhook(String(BOT_A.id), secret, JSON.stringify(makeUpdate.message('x', { updateId: 10_000 + i })))),
    );
    const accepted = answers.filter((a) => a.status === 200);
    const busy = answers.filter((a) => a.status === 503);
    expect(accepted).toHaveLength(DEFAULT_WEBHOOK_MAX_IN_FLIGHT);
    expect(busy).toHaveLength(100 - DEFAULT_WEBHOOK_MAX_IN_FLIGHT);
    expect(busy[0]).toEqual({ status: 503, body: { ok: false, error: 'busy' }, retryAfterSec: 1 });
    expect(h.runtime.inFlight).toBe(DEFAULT_WEBHOOK_MAX_IN_FLIGHT);
    open();
    await h.runtime.drain();
    expect(started).toHaveLength(DEFAULT_WEBHOOK_MAX_IN_FLIGHT);
    expect(h.runtime.inFlight).toBe(0);
  });

  it('accepts a busy update again once a slot is free, because the 503 skips the dedupe', async () => {
    const { feature, open } = gated();
    const h = harness({ features: [feature] });
    const secret = webhookSecret(MASTER, BOT_A.id);
    const post = (id: number) => h.runtime.receiveWebhook(String(BOT_A.id), secret, JSON.stringify(makeUpdate.message('x', { updateId: id })));
    await Promise.all(Array.from({ length: DEFAULT_WEBHOOK_MAX_IN_FLIGHT }, (_, i) => post(20_000 + i)));
    expect((await post(30_000)).status).toBe(503);
    open();
    await h.runtime.drain();
    expect(await post(30_000)).toEqual({ status: 200, body: { ok: true } });
  });
});

describe('receiveUpdate', () => {
  it('sends the Retry-After header with a 503 answer', async () => {
    const runtime = { receiveWebhook: async () => ({ status: 503, body: { ok: false, error: 'busy' }, retryAfterSec: 1 }) };
    const req = new Request('http://localhost/tg/bots/1', { method: 'POST', body: '{}' });
    const ctx = { req, params: { botId: '1' }, get: () => runtime };
    const res = await receiveUpdate({ ctx } as unknown as HandlerArgs);
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('1');
  });
});
