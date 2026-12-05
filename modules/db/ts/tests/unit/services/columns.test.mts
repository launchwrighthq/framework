import { afterEach, describe, expect, it, vi } from 'vitest';
import { unixSeconds, uuid4, uuidv7 } from '../../../src/services/columns.mts';

afterEach(() => {
  vi.useRealTimers();
});

describe('unixSeconds', () => {
  it('gives the seconds since the epoch with the milliseconds as a fraction', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_250 });
    expect(unixSeconds()).toBe(1_700_000_000.25);
    vi.setSystemTime(0);
    expect(unixSeconds()).toBe(0);
  });
});

describe('uuidv7', () => {
  it('sorts the ids of one process in the order it made them, also within one millisecond', () => {
    // 5000 ids take a few milliseconds, so many of them share a millisecond.
    const made = Array.from({ length: 5000 }, () => uuidv7());
    expect([...made].sort()).toEqual(made);
    expect(new Set(made).size).toBe(made.length);
  });

  it('gives version 7 and the RFC 9562 variant', () => {
    expect(uuidv7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('uuid4', () => {
  it('gives a new version 4 id on each call', () => {
    const made = Array.from({ length: 100 }, () => uuid4());
    expect(new Set(made).size).toBe(made.length);
    for (const id of made) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
