import { type Container, token } from '@launchwrighthq/kernel';
import type { StatsEngine } from './services/engine.mts';
import type { SnapshotStore } from './services/snapshots.mts';
import type { StatSource } from './services/types.mts';

/** The rollup engine: sources, marks, runs, reads and status. */
export const STATS = token<StatsEngine>('stats');

/** The sources that providers add during register. The engine registers each one when it is built. */
export const STAT_SOURCES = token<readonly StatSource<any, any, any>[]>('stats.sources');

/**
 * Adds `source` to `STAT_SOURCES`. Call it in the `register` of a provider, so `lw stats`, which
 * only registers the providers, sees the source too.
 */
export function addStatSource<S extends StatSource<any, any, any>>(app: Pick<Container, 'has' | 'get' | 'instance'>, source: S): S {
  app.instance(STAT_SOURCES, [...(app.has(STAT_SOURCES) ? app.get(STAT_SOURCES) : []), source]);
  return source;
}

/** The stored snapshots. */
export const SNAPSHOTS = token<SnapshotStore>('stats.snapshots');
