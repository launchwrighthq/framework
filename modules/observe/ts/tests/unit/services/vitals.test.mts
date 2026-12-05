import { DB, dbProvider, sql } from '@launchwrighthq/db';
import { CLOCK, createApp } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeLogDriver, LOGS, observeProvider, Vitals, VITALS, VITALS_BUCKETS, VITALS_SINK, type VitalsRuntime } from '../../../src/index.mts';

function fakeRuntime(): VitalsRuntime & { closed: boolean } {
  return {
    closed: false,
    loopLag: () => ({ mean: 1.5, max: 40 }),
    gc: () => ({ count: 3, major: 1, totalMs: 12, maxMs: 9 }),
    heapMb: () => 87,
    close() {
      this.closed = true;
    },
  };
}

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

describe('Vitals', () => {
  it('counts requests and errors and reads p95 from the buckets', () => {
    const clock = fakeClock();
    const v = new Vitals({ clock, runtime: fakeRuntime(), instanceId: 'abcd1234' });
    for (let i = 0; i < 19; i++) v.noteRequest('2xx', 20);
    v.noteRequest('5xx', 400);
    v.noteRequest('4xx', 3);
    v.noteRequest('aborted', 7);
    const line = v.line();
    expect(line).toMatchObject({ vitals: true, instanceId: 'abcd1234', requests: 22, err4xx: 1, err5xx: 1, aborted: 1, over: 0, p95: 25 });
    expect(line).toMatchObject({ eventLoopLagMs: { mean: 1.5, max: 40 }, gcMs: { count: 3, major: 1, totalMs: 12, maxMs: 9 }, heapMb: 87 });
  });

  it('gives the top bucket as a floor when the tail is past it', () => {
    const v = new Vitals({ clock: fakeClock(), runtime: fakeRuntime() });
    v.noteRequest('2xx', 60_000);
    expect(v.line()).toMatchObject({ requests: 1, over: 1, p95: VITALS_BUCKETS.at(-1) });
  });

  it('starts a new window when it writes the line', () => {
    const v = new Vitals({ clock: fakeClock(), runtime: fakeRuntime() });
    v.noteRequest('2xx', 5);
    v.noteSql('primary', 'select', 4);
    v.noteSql('primary', 'select', 10);
    v.noteCheckoutWait('replica', 2);
    v.registerPool('primary', () => ({ total: 10, idle: 7, waiting: 0 }));
    const first = v.line() as { sql: any; checkoutWaitMs: any; pool: unknown };
    expect(first.sql.primary.select).toEqual({ count: 2, totalMs: 14, maxMs: 10 });
    expect(first.checkoutWaitMs.replica).toEqual({ count: 1, totalMs: 2, maxMs: 2 });
    expect(first.pool).toEqual({ primary: { total: 10, idle: 7, waiting: 0 } });
    expect(v.line()).toMatchObject({ requests: 0, p95: null });
  });
});

describe('observeProvider vitals', () => {
  it('writes one vitals line per interval on the default logger', async () => {
    const clock = fakeClock();
    const app = createApp({ providers: [observeProvider], config: { observe: { logs: { default: 'fake' }, vitals: { intervalMs: 60_000 } } } });
    app.instance(CLOCK, clock);
    await app.boot();
    stops.push(() => app.shutdown());
    app.get(VITALS).noteRequest('5xx', 30);
    await clock.advance(60_000);
    await clock.advance(60_000);
    const lines = (app.get(LOGS).driver('fake') as FakeLogDriver).lines;
    expect(lines.map((l) => [l.msg, l.fields.requests, l.fields.err5xx])).toEqual([
      ['vitals', 1, 1],
      ['vitals', 0, 0],
    ]);
  });

  it('binds the vitals sink to the vitals of the line when the line is on', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { logs: { default: 'fake' }, vitals: { intervalMs: 60_000 } } } });
    app.instance(CLOCK, fakeClock());
    await app.boot();
    stops.push(() => app.shutdown());
    expect(app.get(VITALS_SINK)).toBe(app.get(VITALS));
  });

  it('notes the SQL of the Db of db on the line when the line is on', async () => {
    const app = createApp({
      providers: [dbProvider, observeProvider],
      config: { db: { driver: 'pglite' }, observe: { logs: { default: 'fake' }, vitals: { intervalMs: 60_000 } } },
    });
    app.instance(CLOCK, fakeClock());
    await app.boot();
    stops.push(() => app.shutdown());
    app.get(VITALS).line();
    await app.get(DB).execute(sql`select 1`);
    const line = app.get(VITALS).line() as { sql: { primary: { select: { count: number } } } };
    expect(line.sql.primary.select.count).toBe(1);
  });

  it('binds no vitals sink when the line is off', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { logs: { default: 'fake' } } } });
    await app.boot();
    stops.push(() => app.shutdown());
    expect(app.has(VITALS_SINK)).toBe(false);
  });
});
