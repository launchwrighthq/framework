import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTimers } from '@launchwrighthq/testing';
import { FakeLogDriver, logBudget } from '../../../src/index.mts';

describe('logBudget', () => {
  beforeEach(() => {
    fakeTimers();
    vi.setSystemTime(new Date('2026-11-11T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes N lines per key per window, then writes one summary line when the window ends', async () => {
    const inner = new FakeLogDriver();
    const d = logBudget(inner, { perKey: 2, windowMs: 1000 });
    for (let i = 0; i < 5; i++) await d.write({ level: 'error', msg: 'db down' });
    await d.write({ level: 'info', msg: 'other' });
    expect(inner.lines.map((l) => l.msg)).toEqual(['db down', 'db down', 'other']);

    await vi.advanceTimersByTimeAsync(1000);
    expect(inner.lines.map((l) => l.msg)).toEqual(['db down', 'db down', 'other', 'db down suppressed 3 lines']);
    expect(inner.lines[3]).toMatchObject({ level: 'warn', fields: { budgetKey: 'db down', suppressed: 3 } });

    await vi.advanceTimersByTimeAsync(5000);
    expect(inner.lines).toHaveLength(4);
  });

  it('starts a new window after the old one ends', async () => {
    const inner = new FakeLogDriver();
    const d = logBudget(inner, { perKey: 1, windowMs: 1000 });
    await d.write({ level: 'info', msg: 'tick' });
    await d.write({ level: 'info', msg: 'tick' });
    vi.setSystemTime(Date.now() + 1000);
    await d.write({ level: 'info', msg: 'tick' });
    expect(inner.lines.map((l) => l.msg)).toEqual(['tick', 'tick suppressed 1 lines', 'tick']);
    await vi.advanceTimersByTimeAsync(2000);
    expect(inner.lines).toHaveLength(3);
  });

  it('uses a custom key, and flush writes the counts so far', async () => {
    const inner = new FakeLogDriver();
    const d = logBudget(inner, { perKey: 1, windowMs: 60_000, key: (r) => String(r.fields?.route) });
    await d.write({ level: 'info', msg: 'hit', fields: { route: '/a' } });
    await d.write({ level: 'info', msg: 'hit again', fields: { route: '/a' } });
    await d.write({ level: 'info', msg: 'hit', fields: { route: '/b' } });
    await d.flush();
    expect(inner.lines.map((l) => l.msg)).toEqual(['hit', 'hit', '/a suppressed 1 lines']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(inner.lines).toHaveLength(3);
  });

  it('keeps the name, the specVersion and the capabilities of the inner driver', () => {
    const inner = new FakeLogDriver();
    const d = logBudget(inner, { perKey: 1, windowMs: 1 });
    expect([d.name, d.specVersion, d.supports('batch')]).toEqual(['fake', '1', false]);
  });

  it('redacts a secret value of the key in the summary line', async () => {
    const inner = new FakeLogDriver();
    const d = logBudget(inner, { perKey: 1, windowMs: 1000 });
    for (let i = 0; i < 2; i++) await d.write({ level: 'warn', msg: 'login failed password=hunter2' });
    await d.flush();
    expect(inner.lines[1]).toMatchObject({
      msg: 'login failed password=[redacted] suppressed 1 lines',
      fields: { budgetKey: 'login failed password=[redacted]', suppressed: 1 },
    });
  });

  it('refuses a perKey or windowMs below 1', () => {
    expect(() => logBudget(new FakeLogDriver(), { perKey: 0, windowMs: 1 })).toThrow(expect.objectContaining({ code: 'observe.budget.invalid' }));
  });
});
