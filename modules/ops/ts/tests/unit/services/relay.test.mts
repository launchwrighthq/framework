import { jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { AlertRelay, FakeAlertSink, LogAlertSink } from '../../../src/index.mts';

function relay(windowMs = 60_000) {
  let t = new Date('2026-11-11T12:00:00.000Z').getTime();
  const sink = new FakeAlertSink();
  const r = new AlertRelay(() => sink, { windowMs, now: () => new Date(t) });
  return { r, sink, advance: (ms: number) => void (t += ms) };
}

describe('AlertRelay', () => {
  it('delivers a key once per window and counts the raises it held back', async () => {
    const { r, sink, advance } = relay();
    expect(await r.raise({ key: 'k', severity: 'warning', message: 'one' })).toEqual({ delivered: true, suppressed: 0 });
    advance(10_000);
    expect(await r.raise({ key: 'k', severity: 'warning', message: 'two' })).toEqual({ delivered: false, suppressed: 1 });
    expect(await r.raise({ key: 'k', severity: 'info', message: 'three' })).toEqual({ delivered: false, suppressed: 2 });
    advance(50_000);
    expect(await r.raise({ key: 'k', severity: 'warning', message: 'four' })).toEqual({ delivered: true, suppressed: 2 });
    expect(sink.delivered.map((a) => [a.message, a.suppressed])).toEqual([
      ['one', 0],
      ['four', 2],
    ]);
  });

  it('keeps one window per key', async () => {
    const { r, sink } = relay();
    await r.raise({ key: 'a', severity: 'warning', message: 'a' });
    await r.raise({ key: 'b', severity: 'warning', message: 'b' });
    expect(sink.delivered.map((a) => a.key)).toEqual(['a', 'b']);
  });

  it('a higher severity inside the window delivers at once', async () => {
    const { r, sink } = relay();
    await r.raise({ key: 'k', severity: 'warning', message: 'slow' });
    expect((await r.raise({ key: 'k', severity: 'critical', message: 'down' })).delivered).toBe(true);
    expect((await r.raise({ key: 'k', severity: 'critical', message: 'down' })).delivered).toBe(false);
    expect(sink.delivered.map((a) => a.severity)).toEqual(['warning', 'critical']);
  });

  it('clear() lets the next raise of the key deliver at once', async () => {
    const { r, sink } = relay();
    await r.raise({ key: 'k', severity: 'critical', message: 'down' });
    r.clear('k');
    await r.raise({ key: 'k', severity: 'critical', message: 'down again' });
    expect(sink.delivered).toHaveLength(2);
  });

  it('passes the clear of a delivered key to the sink resolve', async () => {
    const { r, sink } = relay();
    await r.raise({ key: 'k', severity: 'critical', message: 'down' });
    await r.clear('k');
    await r.clear('never-raised');
    expect(sink.resolved).toEqual([{ key: 'k', at: new Date('2026-11-11T12:00:00.000Z') }]);
  });

  it('keeps the record when the sink resolve fails, so the next clear tries again', async () => {
    const { r, sink } = relay();
    await r.raise({ key: 'k', severity: 'critical', message: 'down' });
    sink.failing = true;
    await expect(r.clear('k')).rejects.toMatchObject({ code: 'ops.alerts.deliver' });
    sink.failing = false;
    await r.clear('k');
    expect(sink.resolved.map((x) => x.key)).toEqual(['k']);
  });

  it('a failed delivery rejects with ops.alerts.deliver and records nothing', async () => {
    const { r, sink } = relay();
    sink.failing = true;
    await expect(r.raise({ key: 'k', severity: 'critical', message: 'x' })).rejects.toMatchObject({ code: 'ops.alerts.deliver' });
    sink.failing = false;
    expect((await r.raise({ key: 'k', severity: 'critical', message: 'x' })).delivered).toBe(true);
  });

  it('a bad severity throws ops.alerts.input', async () => {
    const { r } = relay();
    await expect(r.raise({ key: 'k', severity: 'loud' as 'info', message: 'x' })).rejects.toMatchObject({ code: 'ops.alerts.input' });
  });

  it('the log sink writes critical at error level', async () => {
    const lines: string[] = [];
    const r = new AlertRelay(() => new LogAlertSink(jsonLogger({ write: (l) => lines.push(l) })), { windowMs: 1000 });
    await r.raise({ key: 'ops.status.vast', severity: 'critical', message: 'vast: 7.50 USD left' });
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 'error', msg: 'ops alert', key: 'ops.status.vast', severity: 'critical' });
  });
});
