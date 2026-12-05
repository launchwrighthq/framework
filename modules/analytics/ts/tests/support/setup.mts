// Shared setup of the unit tests: PGlite with the analytics tables, a fake cache, a fake pixel manager.
import { FakeCacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { AdPixelManager, type AnalyticsConfig, analyticsConfig, AnalyticsService, analyticsTables } from '../../src/index.mts';

export const T1 = '0190f0f0-0000-7000-8000-000000000001';
export const T2 = '0190f0f0-0000-7000-8000-000000000002';

export interface Setup {
  db: Db;
  cache: FakeCacheDriver;
  clock: { now: number };
  analytics: AnalyticsService;
  cfg: AnalyticsConfig;
}

export async function setup(over: Record<string, unknown> = {}): Promise<Setup> {
  const db = await createTestDb(analyticsTables);
  const clock = { now: Date.parse('2026-11-11T10:00:00Z') };
  const cache = new FakeCacheDriver({ now: () => clock.now });
  const cfg = analyticsConfig.parse(over);
  const pixels = new AdPixelManager(cfg.pixels, createContainer(), { cache });
  const analytics = new AnalyticsService({ db, cache, pixels, now: () => clock.now }, cfg);
  return { db, cache, clock, analytics, cfg };
}
