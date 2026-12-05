// Polling under a leader lease: one poller per bot, the webhook deleted once, offsets, dedupe.
import { describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { makeUpdate } from '../../../../src/testing/index.mts';
import { BOT_B, harness, memoryLease } from '../../../support/harness.mts';

describe('polling', () => {
  it('polls only with the lease, deletes the webhook once, moves the offset and runs each update once', async () => {
    const seen: number[] = [];
    const feature = defineFeature({ name: 'count', bots: ['manager'], messages: [{ priority: 1, run: (ctx) => void seen.push(ctx.update.update_id) }] });
    const lease = memoryLease();
    const one = harness({ features: [feature], lease });
    const two = harness({ features: [feature], lease });
    const bot = (await one.registry.get(BOT_B.id))!;
    one.api.queueUpdates(BOT_B.id, [makeUpdate.message('a', { updateId: 10 }), makeUpdate.message('b', { updateId: 11 })]);

    const p1 = await one.runtime.poller(bot);
    const p2 = await two.runtime.poller(bot);
    expect(await p1.runOnce()).toBe(2);
    expect(await p2.runOnce()).toBe('standby');
    expect(seen).toEqual([10, 11]);
    expect(one.api.callsOf('deleteWebhook')).toHaveLength(1);

    // The same update twice in one batch: dedupe drops the second.
    one.api.queueUpdates(BOT_B.id, [makeUpdate.message('c', { updateId: 12 }), makeUpdate.message('c', { updateId: 12 })]);
    expect(await p1.runOnce()).toBe(2);
    expect(seen).toEqual([10, 11, 12]);
    expect(one.api.callsOf('getUpdates').at(-1)).toMatchObject({ offset: 12, timeout: 0 });
    expect(await p1.runOnce()).toBe(0);
    expect(one.api.callsOf('getUpdates').at(-1)).toMatchObject({ offset: 13 });
    expect(one.api.callsOf('deleteWebhook')).toHaveLength(1);

    await p1.stop();
    expect(await p2.runOnce()).toBe(0);
  });

  it('starts pollers for the polling bots and stops them', async () => {
    const h = harness({ lease: memoryLease() });
    const started = await h.runtime.startPolling();
    expect(started.map((b) => b.name)).toEqual(['manager']);
    await vi.waitFor(() => expect(h.api.callsOf('getUpdates').length).toBeGreaterThan(0));
    await h.runtime.stop();
  });

  it('refuses a poller without a lease', async () => {
    const h = harness();
    const bot = (await h.registry.get(BOT_B.id))!;
    await expect(h.runtime.poller(bot)).rejects.toMatchObject({ code: 'telegram.polling.lease' });
  });
});
