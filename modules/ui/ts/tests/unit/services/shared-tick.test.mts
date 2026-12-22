import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onTick } from '../../../src/services/shared-tick.mts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
afterEach(() => void vi.useRealTimers());

describe('onTick', () => {
  it('runs one timer for all listeners of a period, and none after the last stop', () => {
    const calls: string[] = [];
    const stops = ['a', 'b'].map((name) => onTick(1000, () => calls.push(name)));
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(['a', 'b']);
    stops[0]?.();
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(['a', 'b', 'b']);
    stops[1]?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts again after a stop, and a second stop call changes nothing', () => {
    let count = 0;
    const stop = onTick(500, () => undefined);
    stop();
    const next = onTick(500, () => (count += 1));
    stop();
    vi.advanceTimersByTime(500);
    next();
    expect(count).toBe(1);
  });
});
