// The time of each Audience card on the volume seed `packages/db/seeds/audience-volume.mts`. With
// LW_TEST_AUDIENCE_VOLUME=1 the file seeds 50 000 users over 90 days on its own database of the
// test Postgres; without it, 1 000 users on PGlite, so the gate stays fast. Each request clears the
// answer cache first. The readings print as `audience-volume <pass> <ms> <path>` lines.
import { ACQUISITIONS, ACQUISITIONS_SOURCE, ACTIVE_DAYS_SOURCE, AUDIENCE, sourceInputOf } from '@launchwrighthq/audience';
import { analyticsRollupState, analyticsSnapshots, STATS } from '@launchwrighthq/analytics';
import { CACHE } from '@launchwrighthq/cache';
import { DB, openDb, sql } from '@launchwrighthq/db';
import { serverUrl, sourceTemplate, workerDatabase } from '@launchwrighthq/db/testing';
import { workerNumber } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../apps/api/src/main.mts';
import { seedAudienceVolume, VOLUME_DOORS } from '../../packages/db/seeds/audience-volume.mts';
import { type Booted, bootPlayground, configWith, request, signedIn } from '../support/playground.mts';

const VOLUME = process.env['LW_TEST_AUDIENCE_VOLUME'] === '1';
const SIZE = { users: VOLUME ? 50_000 : 1_000, days: 90 };
/** The answer time that each card must stay under, from the request to the parsed body. */
const LIMIT_MS = 1_000;
/** Worker databases of this file take numbers from here, so no other test file meets their rows. */
const WORKER_BASE = 900;
const ROLLUP_SOURCES = [ACQUISITIONS_SOURCE, ACTIVE_DAYS_SOURCE];

/** One request per card and range; the acquisition cards in both modes. */
const PATHS: string[] = [
  ...['30d', 'all'].map((range) => `/geo?range=${range}&metric=new`),
  ...['engine', 'social', 'source', 'channel'].flatMap((by) => ['new', 'active'].flatMap((mode) => ['30d', 'all'].map((range) => `/acquisition?range=${range}&by=${by}&mode=${mode}`))),
  ...['30d', 'all'].map((range) => `/devices?range=${range}`),
  '/reach',
  '/languages',
  ...['queries', 'pages'].flatMap((card) => ['30d', 'all'].map((range) => `/seo/${card}?range=${range}`)),
];

let booted: Booted;
let cookie: string;
let database: { url: string; name: string } | null = null;

async function dropDatabase(name: string): Promise<void> {
  const admin = openDb({ driver: 'pg', url: serverUrl() });
  try {
    await admin.execute(sql.raw(`drop database if exists "${name}" with (force)`));
  } finally {
    await admin.close();
  }
}

/** A fresh database with the playground migrations: the worker clone of the template, dropped first. */
async function volumeDatabase(): Promise<{ url: string; name: string }> {
  const template = await sourceTemplate({ migrations: MIGRATIONS });
  const n = WORKER_BASE + workerNumber();
  const name = template.replace(/_tpl$/, `_w${n}`);
  await dropDatabase(name);
  return { url: await workerDatabase(serverUrl(), template, n), name };
}

beforeAll(async () => {
  if (VOLUME) {
    database = await volumeDatabase();
    const url = database.url;
    booted = await bootPlayground({ config: configWith((c) => void (c.modules['db'] = { driver: 'pg', url })) });
  } else {
    booted = await bootPlayground();
  }
  await seedAudienceVolume(booted.app.get(DB), { ...SIZE, now: new Date() });
  ({ cookie } = await signedIn(booted.app, ['console.enter', 'audience.read']));
});

// One request per path first, so the readings hold no first compile of a route or a query plan.
beforeAll(async () => {
  for (const path of PATHS) await timed(path);
});

afterAll(async () => {
  await booted?.app.shutdown();
  if (database !== null) await dropDatabase(database.name);
});

/** The time of one request with the answer cache cleared first. */
async function timed(path: string): Promise<number> {
  await booted.app.get(CACHE).delPrefix('audience:');
  const started = performance.now();
  const res = await request(booted.hono, `/v1/console/audience${path}`, { headers: { cookie } });
  await res.json();
  const ms = Math.round(performance.now() - started);
  expect(res.status, path).toBe(200);
  return ms;
}

/** Runs each audience rollup source until its backfill reaches the first fact. */
async function completeRollups(): Promise<void> {
  const stats = booted.app.get(STATS);
  for (const source of ROLLUP_SOURCES) {
    for (let run = 0; !(await stats.run(source)).complete; run += 1) {
      if (run > SIZE.days) throw new Error(`rollup ${source} did not complete in ${SIZE.days} runs`);
    }
  }
}

/** Forgets the audience snapshots and the coverage of the audience rollups: every read counts live. */
async function forgetJobs(): Promise<void> {
  const db = booted.app.get(DB);
  await db.execute(sql`delete from ${analyticsSnapshots} where ${analyticsSnapshots.key} like 'audience.%'`);
  await db.execute(sql`delete from ${analyticsRollupState} where ${analyticsRollupState.source} in (${sql.join(ROLLUP_SOURCES.map((s) => sql`${s}`), sql`, `)})`);
}

async function readings(pass: string, before: () => Promise<void>): Promise<Array<{ path: string; ms: number }>> {
  const out: Array<{ path: string; ms: number }> = [];
  for (const path of PATHS) {
    await before();
    out.push({ path, ms: await timed(path) });
  }
  for (const r of out) console.log(`audience-volume ${pass} ${r.ms} ${r.path}`);
  return out;
}

describe('Audience cards on volume', () => {
  it('answers each card in under 1 s with the answer cache cold', async () => {
    await forgetJobs();
    await completeRollups();
    await booted.app.get(AUDIENCE).refreshSnapshots();
    const slow = (await readings('jobs', async () => undefined)).filter((r) => r.ms >= LIMIT_MS);
    expect(slow).toEqual([]);
  });

  it('answers each card with no snapshot and no rollup', async () => {
    // The state before the first run of the jobs. It has no time limit: the analytics engine then
    // counts each event of the range live, so the readings are a record only.
    const live = await readings('live', forgetJobs);
    expect(live.map((r) => r.path)).toEqual(PATHS);
  });

  it('gives each seed door the acquisition that the source rules give', () => {
    const acquisitions = booted.app.get(ACQUISITIONS);
    for (const door of VOLUME_DOORS) {
      const { source, channel, rule } = acquisitions.classify(sourceInputOf(door.touch, door.referral));
      expect({ source, channel, rule }, JSON.stringify(door.touch)).toEqual({ source: door.source, channel: door.channel, rule: door.rule });
    }
  });
});
