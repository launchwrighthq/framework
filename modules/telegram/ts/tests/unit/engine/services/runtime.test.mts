// The pollers read the bot list again, so a bot added after boot is polled and a bot that
// was deactivated is not.
import type { Db } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelegramTestDb } from '../../../../src/testing/index.mts';
import { BOT_B, type Harness, harness, memoryLease } from '../../../support/harness.mts';

const NEW = { id: 333333, token: '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC' };

let db: Db;
let h: Harness | undefined;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await h?.runtime.stop();
  h = undefined;
  await db.close();
});

describe('TelegramRuntime.refreshPollers', () => {
  it('starts a poller for a polling bot added after the start', async () => {
    h = harness({ db, lease: memoryLease() });
    await h.runtime.startPolling();
    await h.registry.add({ token: NEW.token, name: 'late', transport: 'polling' });
    expect(await h.runtime.refreshPollers()).toMatchObject({ started: [NEW.id], stopped: [] });
    await vi.waitFor(() => expect(h?.api.calls.some((c) => c.botId === NEW.id && c.method === 'getUpdates')).toBe(true));
  });

  it('stops the poller of a bot that was deactivated', async () => {
    h = harness({ db, lease: memoryLease() });
    await h.registry.add({ token: NEW.token, name: 'late', transport: 'polling' });
    await h.runtime.startPolling();
    await h.registry.deactivate(NEW.id);
    expect(await h.runtime.refreshPollers()).toMatchObject({ started: [], stopped: [NEW.id] });
  });
});

describe('TelegramRuntime.startPolling', () => {
  it('reads the bot list again every rescanMs', async () => {
    const clock = fakeClock('2026-11-13T10:00:00Z');
    h = harness({ db, lease: memoryLease(), clock, polling: { rescanMs: 30_000 } });
    expect((await h.runtime.startPolling()).map((b) => b.id)).toEqual([BOT_B.id]);
    await h.registry.add({ token: NEW.token, name: 'late', transport: 'polling' });
    await clock.advance(30_000);
    await vi.waitFor(() => expect(h?.api.calls.some((c) => c.botId === NEW.id && c.method === 'getUpdates')).toBe(true));
  });
});
