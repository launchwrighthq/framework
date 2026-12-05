import { describe, expect, it, vi } from 'vitest';
import { fakeTimers } from '../../../src/services/fake-timers.mts';

describe('fakeTimers', () => {
  it('fakes timers and Date but keeps setImmediate real', async () => {
    fakeTimers();
    expect(vi.isFakeTimers()).toBe(true);
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 1000);
    const before = Date.now();
    vi.advanceTimersByTime(1000);
    expect(fired).toBe(true);
    expect(Date.now() - before).toBe(1000);
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
});
