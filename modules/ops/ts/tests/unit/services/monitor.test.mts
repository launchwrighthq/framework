import { createApp, type Clock } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { AlertRelay, FakeAlertSink, OPS_STATUS, opsProvider, StatusMonitor, type StatusManager } from '../../../src/index.mts';

/**
 * A clock whose sleeps end only when the test calls fire(). A sleep that its signal aborts
 * rejects, as the kernel clock does.
 */
function heldClock(): Clock & { fire(): void; sleeping(): number } {
  const waiting = new Set<() => void>();
  return {
    now: () => 0,
    date: () => new Date(0),
    sleep(_ms, signal) {
      return new Promise<void>((resolve, reject) => {
        const wake = (): void => {
          waiting.delete(wake);
          resolve();
        };
        waiting.add(wake);
        signal?.addEventListener('abort', () => {
          waiting.delete(wake);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    },
    fire() {
      for (const wake of [...waiting]) wake();
    },
    sleeping: () => waiting.size,
  };
}

const apps: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.shutdown();
});

async function probes(drivers: Record<string, Record<string, unknown>>): Promise<StatusManager> {
  const app = createApp({ providers: [opsProvider], config: { ops: { status: { drivers } } } });
  apps.push(app);
  await app.boot();
  return app.get(OPS_STATUS);
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('StatusMonitor', () => {
  it('gives ops.status.timeout for a probe that hangs past the deadline', async () => {
    const manager = await probes({ fake: { scenario: 'hang' } });
    const clock = heldClock();
    const monitor = new StatusMonitor(manager, new AlertRelay(() => new FakeAlertSink(), { windowMs: 1000 }), { timeoutMs: 5000, concurrency: 4, clock });
    const reading = monitor.read();
    await settle();
    clock.fire();
    expect(await reading).toEqual([
      { supplier: 'fake', ok: false, detail: 'fake: the probe gave no answer within 5000 ms', error: 'ops.status.timeout', alerted: false },
    ]);
  });

  it('raises a warning alert for a probe that hangs', async () => {
    const manager = await probes({ fake: { scenario: 'hang' } });
    const clock = heldClock();
    const sink = new FakeAlertSink();
    const monitor = new StatusMonitor(manager, new AlertRelay(() => sink, { windowMs: 1000 }), { timeoutMs: 5000, concurrency: 4, clock });
    const check = monitor.check();
    await settle();
    clock.fire();
    await check;
    expect(sink.delivered.map((a) => [a.key, a.severity])).toEqual([['ops.status.fake', 'warning']]);
  });

  it('stops the deadline timer of a probe that answers in time', async () => {
    const manager = await probes({ fake: {} });
    const clock = heldClock();
    const monitor = new StatusMonitor(manager, new AlertRelay(() => new FakeAlertSink(), { windowMs: 1000 }), { timeoutMs: 5000, concurrency: 4, clock });
    expect((await monitor.read())[0]).toMatchObject({ supplier: 'fake', ok: true });
    expect(clock.sleeping()).toBe(0);
  });

  it('runs no more probes at once than the concurrency allows', async () => {
    const app = createApp({ providers: [opsProvider], config: { ops: { status: { accounts: ['a', 'b', 'c'].map((label) => ({ driver: 'fake', label, scenario: 'hang' })) } } } });
    apps.push(app);
    await app.boot();
    const manager = app.get(OPS_STATUS);
    const clock = heldClock();
    const monitor = new StatusMonitor(manager, new AlertRelay(() => new FakeAlertSink(), { windowMs: 1000 }), { timeoutMs: 5000, concurrency: 2, clock });
    const reading = monitor.read();
    await settle();
    expect(clock.sleeping()).toBe(2);
    clock.fire();
    await settle();
    expect(clock.sleeping()).toBe(1);
    clock.fire();
    expect((await reading).map((r) => [r.supplier, r.error])).toEqual([
      ['fake/a', 'ops.status.timeout'],
      ['fake/b', 'ops.status.timeout'],
      ['fake/c', 'ops.status.timeout'],
    ]);
  });
});
