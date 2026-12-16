import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { LiveWriteQueue } from '../../../src/services/live-queue.mts';
import { masker } from '../../../src/services/mask.mts';

/** A write that resolves when the test calls `open`. */
function gate(): { wait: Promise<void>; open(): void } {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

describe('LiveWriteQueue', () => {
  it('runs the writes one at a time in call order', async () => {
    const done: string[] = [];
    const first = gate();
    const queue = new LiveWriteQueue(masker([]), () => undefined);
    queue.push('a', async () => {
      await first.wait;
      done.push('a');
    });
    queue.push('b', async () => {
      done.push('b');
    });
    expect(done).toEqual([]);
    first.open();
    await queue.drain();
    expect(done).toEqual(['a', 'b']);
  });

  it('skips a queued write that has a newer one with the same key behind it', async () => {
    const done: string[] = [];
    const first = gate();
    const queue = new LiveWriteQueue(masker([]), () => undefined);
    queue.push('record', async () => {
      await first.wait;
      done.push('record 1');
    });
    for (const [key, name] of [['record', 'record 2'], ['log a', 'log a 1'], ['record', 'record 3'], ['log a', 'log a 2']]) {
      queue.push(key as string, async () => {
        done.push(name as string);
      });
    }
    first.open();
    await queue.drain();
    expect(done).toEqual(['record 1', 'record 3', 'log a 2']);
  });

  it('prints one masked line per failed write and runs the next write', async () => {
    const err: string[] = [];
    const done: string[] = [];
    const queue = new LiveWriteQueue(masker(['tok-0123456789']), (l) => err.push(l));
    queue.push('a', async () => {
      throw new LaunchwrightError('deploy.run.store', 'run store fake: refused tok-0123456789');
    });
    await queue.drain();
    queue.push('b', async () => {
      done.push('b');
    });
    await queue.drain();
    expect([err, done]).toEqual([['deploy: live record not written: run store fake: refused ***'], ['b']]);
  });
});
