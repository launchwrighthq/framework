import { describe, expect, it } from 'vitest';
import { FakeErrorTracker } from '../../../../src/index.mts';

describe('FakeErrorTracker', () => {
  it('counts each flush call and keeps the events', async () => {
    const tracker = new FakeErrorTracker();
    await tracker.capture(new Error('boom'));
    expect(tracker.flushes).toBe(0);
    await tracker.flush();
    await tracker.flush();
    expect({ flushes: tracker.flushes, events: tracker.events.length }).toEqual({ flushes: 2, events: 1 });
  });

  it('throws on the first flushes that flushFailures names', async () => {
    const tracker = new FakeErrorTracker({ flushFailures: 2 });
    await expect(tracker.flush()).rejects.toMatchObject({ code: 'observe.errors.send' });
    await expect(tracker.flush()).rejects.toMatchObject({ code: 'observe.errors.send' });
    await tracker.flush();
    expect({ flushes: tracker.flushes, flushFailures: tracker.flushFailures }).toEqual({ flushes: 3, flushFailures: 0 });
  });
});
