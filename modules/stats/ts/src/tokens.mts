import { token } from '@launchwrighthq/kernel';
import type { StatsEngine } from './services/engine.mts';
import type { SnapshotStore } from './services/snapshots.mts';

/** The rollup engine: sources, marks, runs, reads and status. */
export const STATS = token<StatsEngine>('stats');

/** The stored snapshots. */
export const SNAPSHOTS = token<SnapshotStore>('stats.snapshots');
