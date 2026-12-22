import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { afterAll, describe, expect, it } from 'vitest';
import { SqsQueueDriver } from '../../../../src/drivers/queue/sqs.mts';
import { SqsSim } from '../../../support/sqs-sim.mts';

describe('SqsQueueDriver', () => {
  const sim = new SqsSim();
  const mock = sim.install();
  afterAll(() => mock.restore());
  const base = 'https://sqs.eu-central-1.amazonaws.com/000000000000';

  it('has delay up to 15 minutes and no priority on a standard queue', async () => {
    const d = new SqsQueueDriver({ region: 'eu-central-1', queueUrl: `${base}/std` });
    expect(d.capabilities).toEqual(new Set(['delay']));
    expect(d.maxDelayMs).toBe(900_000);
    await expect(d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null, runAt: new Date(Date.now() + 3_600_000) })).rejects.toMatchObject({ code: 'queue.delay.max' });
    await expect(d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null, priority: 1 })).rejects.toMatchObject({ code: 'queue.capability' });
    await d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null, runAt: new Date(Date.now() + 120_000) });
    const sent = mock.commandCalls(SendMessageCommand).at(-1)?.args[0].input;
    expect(sent?.DelaySeconds).toBe(120);
  });

  it('drops a second FIFO message with the dedupe key of the same tenant and gives the same id', async () => {
    const d = new SqsQueueDriver({ region: 'eu-central-1', queueUrl: `${base}/dedupe.fifo` });
    expect(d.capabilities).toEqual(new Set(['exactlyOnceWindow']));
    const a = await d.enqueue({ kind: 'pay.capture', payload: { n: 1 }, tenantId: null, dedupeKey: 'order-1' });
    const b = await d.enqueue({ kind: 'pay.capture', payload: { n: 2 }, tenantId: null, dedupeKey: 'order-1' });
    expect(b).toBe(a);
    expect(sim.queues.get(`${base}/dedupe.fifo`)).toHaveLength(1);
    const tenantId = '0190f0f0-0000-7000-8000-00000000000a';
    const c = await d.enqueue({ kind: 'pay.capture', payload: { n: 3 }, tenantId, dedupeKey: 'order-1' });
    expect(c).not.toBe(a);
    expect(sim.queues.get(`${base}/dedupe.fifo`)).toHaveLength(2);
    await expect(d.enqueue({ kind: 'pay.capture', payload: {}, tenantId: null, runAt: new Date(Date.now() + 5_000) })).rejects.toMatchObject({ code: 'queue.capability' });
  });
});
