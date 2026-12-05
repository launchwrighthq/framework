// The menu sync once per release: the leader lock, the release record in the session store, release
// `dev`, and a failed bot that leaves the record absent.
import type { Db } from '@launchwrighthq/db';
import { jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { leader } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSessionStore } from '../../../../src/drivers/session/fake.mts';
import type { BotRef } from '../../../../src/engine/services/context.mts';
import { RELEASE_MENU_LOCK, releaseMenuKey, ReleaseMenuSync } from '../../../../src/menu/services/release-sync.mts';
import { createTelegramTestDb } from '../../../../src/testing/index.mts';

const RELEASE = '1842-a1b2c3d';
const BOTS: BotRef[] = [
  { id: 111111, name: 'brand', kind: 'static', transport: 'webhook' },
  { id: 222222, name: 'manager', kind: 'static', transport: 'polling' },
];

let db: Db;
let store: FakeSessionStore;
let synced: string[];
let lines: string[];
const held: Array<{ release(): Promise<void> }> = [];

beforeAll(async () => {
  db = await createTelegramTestDb();
});

afterAll(async () => {
  await db.close();
});

beforeEach(() => {
  store = new FakeSessionStore();
  synced = [];
  lines = [];
});

afterEach(async () => {
  for (const lock of held.splice(0)) await lock.release();
});

function replica(opts: { release?: string; fail?: string } = {}): ReleaseMenuSync {
  return new ReleaseMenuSync({
    release: opts.release ?? RELEASE,
    lock: () => leader(RELEASE_MENU_LOCK, db),
    store: () => store,
    bots: async () => BOTS,
    sync: async (bot) => {
      if (bot.name === opts.fail) throw new Error(`Bot API refused ${bot.name}`);
      synced.push(bot.name);
      return [];
    },
    clock: fakeClock('2026-11-20T10:40:00Z'),
    log: jsonLogger({ write: (line: string) => void lines.push(line) }),
  });
}

describe('ReleaseMenuSync', () => {
  it('syncs every bot once when two replicas boot one release', async () => {
    expect(await replica().run()).toEqual({ action: 'synced', release: RELEASE, bots: 2 });
    expect(await replica().run()).toEqual({ action: 'skipped', release: RELEASE, reason: 'done' });
    expect(synced).toEqual(['brand', 'manager']);
    expect(await store.get(releaseMenuKey(RELEASE))).toEqual({ at: '2026-11-20T10:40:00.000Z', bots: 2 });
  });

  it('syncs again for the next release', async () => {
    await replica().run();
    expect(await replica({ release: '1843-b2c3d4e' }).run()).toMatchObject({ action: 'synced', bots: 2 });
    expect(synced).toEqual(['brand', 'manager', 'brand', 'manager']);
  });

  it('skips the sync while another replica holds the lock', async () => {
    const other = leader(RELEASE_MENU_LOCK, db);
    held.push(other);
    expect(await other.acquire()).toBe(true);
    expect(await replica().run()).toEqual({ action: 'skipped', release: RELEASE, reason: 'busy' });
    expect(synced).toEqual([]);
  });

  it('syncs nothing for the local release dev', async () => {
    expect(await replica({ release: 'dev' }).run()).toEqual({ action: 'skipped', release: 'dev', reason: 'dev' });
    expect(synced).toEqual([]);
  });

  it('leaves the record absent when a bot fails, so the next boot tries again', async () => {
    const error = await replica({ fail: 'brand' }).run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ code: 'telegram.menu.release', context: { release: RELEASE, bots: ['brand'] } });
    expect(synced).toEqual(['manager']);
    expect(await store.get(releaseMenuKey(RELEASE))).toBeUndefined();
    expect(await replica().run()).toMatchObject({ action: 'synced' });
  });

  it('logs a failed run that start began and settles as failed', async () => {
    const sync = replica({ fail: 'manager' });
    sync.start(Promise.resolve(true));
    expect(await sync.settled()).toMatchObject({ action: 'failed', release: RELEASE });
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([
      expect.objectContaining({ msg: 'telegram.menu.release_failed', release: RELEASE, code: 'telegram.menu.release' }),
    ]);
  });

  it('starts no run when the app stops before it is ready', async () => {
    const sync = replica();
    sync.start(Promise.resolve(false));
    expect(await sync.settled()).toBeUndefined();
    expect(synced).toEqual([]);
  });
});
