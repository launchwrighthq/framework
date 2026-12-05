import { type Db, openDb } from '@launchwrighthq/db';
import { jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { IntervalRunner, leader } from '../../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const runners: IntervalRunner[] = [];
const dbs: Db[] = [];
afterEach(async () => {
  for (const r of runners.splice(0)) await r.stop();
  for (const db of dbs.splice(0)) await db.close();
});

function runner(deps: ConstructorParameters<typeof IntervalRunner>[0] = {}): IntervalRunner {
  const r = new IntervalRunner({ log: quiet, ...deps });
  runners.push(r);
  return r;
}

/** A readiness gate that a test opens. */
function readiness(): { ready: boolean; whenReady: () => Promise<boolean>; open: () => void } {
  let resolve: (v: boolean) => void = () => undefined;
  const ready = new Promise<boolean>((r) => (resolve = r));
  const gate = {
    ready: false,
    whenReady: () => ready,
    open: () => {
      gate.ready = true;
      resolve(true);
    },
  };
  return gate;
}

describe('IntervalRunner', () => {
  it('runs a task every interval on the clock', async () => {
    const clock = fakeClock();
    const r = runner({ clock });
    let runs = 0;
    r.every('count', 1_000, async () => void (runs += 1));
    r.start();
    await clock.advance(999);
    expect(runs).toBe(0);
    await clock.advance(1);
    expect(runs).toBe(1);
    await clock.advance(2_000);
    expect(runs).toBe(3);
  });

  it('skips a tick while the previous run of the task is open', async () => {
    const r = runner({ clock: fakeClock() });
    let release: () => void = () => undefined;
    let runs = 0;
    r.every('slow', 1_000, async () => {
      runs += 1;
      await new Promise<void>((resolve) => (release = resolve));
    });
    const first = r.run('slow');
    expect(await r.run('slow')).toBe('busy');
    release();
    expect(await first).toBe('ran');
    expect(runs).toBe(1);
  });

  it('holds every task until the app is ready, then runs an atStart task once at once', async () => {
    const clock = fakeClock();
    const gate = readiness();
    const r = runner({ clock, lifecycle: gate });
    let runs = 0;
    r.every('boot-once', 60_000, async () => void (runs += 1), { atStart: true });
    r.start();
    expect(await r.run('boot-once')).toBe('not_ready');
    await clock.advance(120_000);
    expect(runs).toBe(0);
    gate.open();
    await clock.advance(0);
    expect(runs).toBe(1);
    await clock.advance(60_000);
    expect(runs).toBe(2);
  });

  it('adds no task on a process that runs no scheduled job', () => {
    const r = runner({ enabled: false });
    r.every('off', 1_000, async () => undefined);
    expect(r.names).toEqual([]);
  });

  it('takes the leader lock for each run and gives it back after the run', async () => {
    const db = openDb({ driver: 'pglite' });
    dbs.push(db);
    const r = runner({ db });
    const other = leader('locked', db);
    expect(await other.acquire()).toBe(true);
    let runs = 0;
    r.every('locked', 1_000, async () => void (runs += 1));
    expect(await r.run('locked')).toBe('not_leader');
    await other.release();
    expect(await r.run('locked')).toBe('ran');
    expect(await other.acquire()).toBe(true);
    await other.release();
    expect(runs).toBe(1);
  });

  it('logs a failed run and runs the next tick', async () => {
    const lines: Array<Record<string, unknown>> = [];
    const r = runner({ log: jsonLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) }) });
    let calls = 0;
    r.every('flaky', 1_000, async () => {
      calls += 1;
      if (calls === 1) throw new Error('first run fails');
    });
    expect(await r.run('flaky')).toBe('failed');
    expect(await r.run('flaky')).toBe('ran');
    expect(lines).toContainEqual(expect.objectContaining({ msg: 'queue.interval.failed', name: 'flaky', error: expect.stringContaining('first run fails') }));
  });

  it('refuses a second task of one name and an interval below 1 ms', () => {
    const r = runner();
    r.every('one', 1_000, async () => undefined);
    expect(() => r.every('one', 1_000, async () => undefined)).toThrow(expect.objectContaining({ code: 'queue.interval.duplicate' }));
    expect(() => r.every('two', 0, async () => undefined)).toThrow(expect.objectContaining({ code: 'queue.interval.every' }));
  });
});
