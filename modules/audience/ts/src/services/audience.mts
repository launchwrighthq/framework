// The figures of the Audience page. Each answer goes through the shared answer cache. Devices,
// reach and languages come from snapshots that job `audience.snapshots` refreshes; the
// acquisition cards read the rollup sources of `STATS`.
import type { RollupEngine, SnapshotStore } from '@launchwrighthq/analytics';
import type { Db } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import type { AudienceConfig } from '../config.mts';
import { type AcquisitionBy, type AcquisitionFigures, acquisitionFigures, type AcquisitionMode } from './acquisition-figures.mts';
import type { AcquisitionService } from './acquisitions.mts';
import type { AnswerCache } from './answer-cache.mts';
import { type DeviceCounts, deviceCounts, type DeviceFigures, deviceFigures } from './device-figures.mts';
import { type GeoFigures, geoFigures, type GeoMetric } from './geo-figures.mts';
import { languageCounts, type LanguageFigures, languageFigures, type LanguageTenants } from './language-figures.mts';
import type { ModulesOn } from './peers.mts';
import { type AudienceOptions, type AudienceRange, rangeOptions, rangeWindow } from './ranges.mts';
import { type ReachCounts, reachCounts, reachFigures, type ReachOn } from './reach-figures.mts';
import { tenantKey, tenantList } from './tenant-scope.mts';

/** The cadence of the snapshots and of job `audience.snapshots`. */
export const SNAPSHOT_EVERY_MS = 600_000;
export const DEVICES_SNAPSHOT = 'audience.devices';
export const REACH_SNAPSHOT = 'audience.reach';
export const LANGUAGES_SNAPSHOT = 'audience.languages';
/** The one range of a figure of now. */
const NOW = 'now';

export interface AudienceDeps {
  db: Db;
  stats: RollupEngine;
  /** A store of the audience snapshots only, so the refresh computes no other module's snapshot. */
  snapshots: SnapshotStore;
  answers: AnswerCache;
  modules: ModulesOn;
  config: AudienceConfig;
  clock: Clock;
  acquisitions: AcquisitionService;
}

/** The tenants of a request: the ids, or null for every tenant. */
export type Tenants = readonly string[] | null;

export interface ReachView extends ReachCounts {
  computedAt: string;
}

/** The figures of the Audience page (token `AUDIENCE`). */
export class AudienceService {
  constructor(readonly deps: AudienceDeps) {
    const every = { everyMs: SNAPSHOT_EVERY_MS };
    deps.snapshots.register<string, DeviceCounts>({
      key: DEVICES_SNAPSHOT,
      ranges: deps.config.ranges,
      ...every,
      compute: (range, now) => deviceCounts(deps.db, range === 'all' ? { from: new Date(0), to: now } : rangeWindow(range as AudienceRange, now)),
    });
    deps.snapshots.register<string, Record<string, ReachCounts>>({ key: REACH_SNAPSHOT, ranges: [NOW], ...every, compute: () => reachCounts(deps.db, this.reachOn()) });
    deps.snapshots.register<string, LanguageTenants>({ key: LANGUAGES_SNAPSHOT, ranges: [NOW], ...every, compute: () => languageCounts(deps.db, deps.config.languageColumns) });
  }

  private reachOn(): ReachOn {
    return { notify: this.deps.modules.notify(), telegram: this.deps.modules.telegram };
  }

  private cached<T>(route: string, tenants: Tenants, params: Record<string, string>, compute: () => Promise<T>): Promise<T> {
    const query = Object.entries(params)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    return this.deps.answers.get(`audience:${route}:${tenantKey(tenants)}:${query}`, compute);
  }

  /** The ranges the cards offer and the range each card starts on. */
  options(): AudienceOptions {
    return rangeOptions(this.deps.config.ranges);
  }

  /** The users by engine, social network, source or channel, New or Active, with the buckets. */
  acquisition(q: { range: AudienceRange; by: AcquisitionBy; mode: AcquisitionMode; tenants: Tenants }): Promise<AcquisitionFigures> {
    return this.cached('acquisition', q.tenants, { range: q.range, by: q.by, mode: q.mode }, async () => {
      const tenantIds = await tenantList(this.deps.db, q.tenants);
      const first = q.range === 'all' ? await this.deps.acquisitions.first(tenantIds) : null;
      return acquisitionFigures({ db: this.deps.db, stats: this.deps.stats }, { by: q.by, mode: q.mode, window: rangeWindow(q.range, this.deps.clock.date(), first), tenantIds });
    });
  }

  /** The Geo figures. `paying` and `revenue` need `payments`; the endpoint checks it. */
  geo(q: { range: AudienceRange; metric: GeoMetric; currency?: string; tenants: Tenants }): Promise<GeoFigures> {
    return this.cached('geo', q.tenants, { range: q.range, metric: q.metric, currency: q.currency ?? '' }, async () => {
      const tenantIds = await tenantList(this.deps.db, q.tenants);
      const first = q.range === 'all' ? new Date(0) : null;
      return geoFigures(this.deps.db, { metric: q.metric, window: rangeWindow(q.range, this.deps.clock.date(), first), tenantIds, ...(q.currency === undefined ? {} : { currency: q.currency }) });
    });
  }

  devices(q: { range: AudienceRange; tenants: Tenants }): Promise<DeviceFigures & { computedAt: string }> {
    return this.cached('devices', q.tenants, { range: q.range }, async () => {
      const snap = await this.deps.snapshots.get<DeviceCounts>(DEVICES_SNAPSHOT, q.range);
      return { ...deviceFigures(snap.value, await tenantList(this.deps.db, q.tenants)), computedAt: snap.computedAt.toISOString() };
    });
  }

  reach(q: { tenants: Tenants }): Promise<ReachView> {
    return this.cached('reach', q.tenants, {}, async () => {
      const snap = await this.deps.snapshots.get<Record<string, ReachCounts>>(REACH_SNAPSHOT, NOW);
      return { ...reachFigures(snap.value, this.reachOn(), await tenantList(this.deps.db, q.tenants)), computedAt: snap.computedAt.toISOString() };
    });
  }

  languages(q: { tenants: Tenants }): Promise<LanguageFigures & { computedAt: string }> {
    return this.cached('languages', q.tenants, {}, async () => {
      const snap = await this.deps.snapshots.get<LanguageTenants>(LANGUAGES_SNAPSHOT, NOW);
      const columns = this.deps.config.languageColumns.map((c) => ({ key: c.key, label: c.label }));
      return { ...languageFigures(snap.value, columns, await tenantList(this.deps.db, q.tenants)), computedAt: snap.computedAt.toISOString() };
    });
  }

  /** Computes the due snapshots of audience. Gives the number computed. */
  refreshSnapshots(): Promise<number> {
    return this.deps.snapshots.refresh();
  }
}
