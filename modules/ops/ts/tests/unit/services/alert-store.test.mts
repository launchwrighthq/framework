import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AlertRelay, DbAlertStore, FakeAlertSink, MemoryAlertStore } from '../../../src/index.mts';
import { opsTables } from '../../../src/schema.mts';

const WINDOW_MS = 60_000;
const START = Date.parse('2026-11-11T12:00:00.000Z');

let db: Db;
let t = START;
beforeEach(async () => {
  db = await createTestDb(opsTables);
  t = START;
});
afterEach(async () => {
  await db.close();
});

/** One process: its own relay and sink on the shared database. */
function replica(): { relay: AlertRelay; sink: FakeAlertSink } {
  const sink = new FakeAlertSink();
  return { sink, relay: new AlertRelay(() => sink, { windowMs: WINDOW_MS, now: () => new Date(t), store: new DbAlertStore(db) }) };
}

const down = { key: 'ops.status.runpod', severity: 'critical', message: 'runpod: 4.00 USD left' } as const;

describe('DbAlertStore', () => {
  it('holds back an alert that a second replica delivered inside the window', async () => {
    const a = replica();
    const b = replica();
    expect(await a.relay.raise(down)).toEqual({ delivered: true, suppressed: 0 });
    expect(await b.relay.raise(down)).toEqual({ delivered: false, suppressed: 1 });
    expect(b.sink.delivered).toEqual([]);
  });

  it('holds back an alert after a restart inside the window', async () => {
    await replica().relay.raise(down);
    t += WINDOW_MS / 2;
    const restarted = replica();
    expect((await restarted.relay.raise(down)).delivered).toBe(false);
    t += WINDOW_MS;
    expect(await restarted.relay.raise(down)).toEqual({ delivered: true, suppressed: 1 });
  });

  it('lets a cleared key deliver at once on another replica', async () => {
    const a = replica();
    await a.relay.raise(down);
    await a.relay.clear(down.key);
    expect((await replica().relay.raise(down)).delivered).toBe(true);
  });

  it('puts the old state back when the delivery fails', async () => {
    const a = replica();
    await a.relay.raise({ ...down, severity: 'warning' });
    a.sink.failing = true;
    await expect(a.relay.raise(down)).rejects.toMatchObject({ code: 'ops.alerts.deliver' });
    a.sink.failing = false;
    expect(await replica().relay.raise(down)).toEqual({ delivered: true, suppressed: 0 });
  });
});

describe('MemoryAlertStore', () => {
  it('keeps the state of one process only', async () => {
    const store = new MemoryAlertStore();
    const first = new AlertRelay(() => new FakeAlertSink(), { windowMs: WINDOW_MS, now: () => new Date(t), store });
    const second = new AlertRelay(() => new FakeAlertSink(), { windowMs: WINDOW_MS, now: () => new Date(t) });
    await first.raise(down);
    expect((await first.raise(down)).delivered).toBe(false);
    expect((await second.raise(down)).delivered).toBe(true);
  });
});
