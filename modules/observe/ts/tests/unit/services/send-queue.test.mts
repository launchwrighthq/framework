import { describe, expect, it } from 'vitest';
import { SendQueue } from '../../../src/index.mts';

/** A send that holds each batch until the test releases it. */
function heldSend(): { send: (batch: string) => Promise<void>; sent: string[]; release: () => void } {
  const sent: string[] = [];
  const waiters: Array<() => void> = [];
  return {
    sent,
    send: (batch) =>
      new Promise<void>((resolve) => {
        sent.push(batch);
        waiters.push(resolve);
      }),
    release: () => waiters.shift()?.(),
  };
}

describe('SendQueue', () => {
  it('keeps at most maxPending batches and drops the oldest waiting batch', async () => {
    const held = heldSend();
    const drops: string[] = [];
    const q = new SendQueue('vl', held.send, { maxPending: 3, onDrop: (d) => drops.push(d) });
    const settled = [q.enqueue('a')];
    await new Promise<void>((r) => setImmediate(r));
    settled.push(...['b', 'c', 'd', 'e'].map((b) => q.enqueue(b)));
    expect(q.pending).toBe(3);
    expect(q.dropped).toBe(2);
    expect(drops).toEqual(['vl', 'vl']);
    // The oldest waiting batches go: `a` is in flight, so `b` and `c` drop and settle at once.
    await Promise.all([settled[1], settled[2]]);
    for (let i = 0; i < 3; i++) {
      held.release();
      await new Promise<void>((r) => setImmediate(r));
    }
    await Promise.all(settled);
    expect(held.sent).toEqual(['a', 'd', 'e']);
  });

  it('rejects only the batch whose send fails and sends the next one', async () => {
    const sent: string[] = [];
    const q = new SendQueue<string>('vl', async (b) => {
      if (b === 'bad') throw new Error('refused');
      sent.push(b);
    });
    const bad = q.enqueue('bad');
    const good = q.enqueue('good');
    await expect(bad).rejects.toThrow('refused');
    await good;
    await q.idle();
    expect(sent).toEqual(['good']);
  });
});
