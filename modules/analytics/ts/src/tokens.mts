import { token } from '@launchwrighthq/kernel';
import type { AdPixelManager } from './services/pixels.mts';
import type { SnapshotStore } from './services/snapshots.mts';
import type { RollupEngine } from './services/stats.mts';
import type { Analytics } from './services/types.mts';

/** The analytics service of the app. */
export const ANALYTICS = token<Analytics>('analytics');

/** The AdPixel drivers. `ANALYTICS.pixels` is the same manager. */
export const AD_PIXELS = token<AdPixelManager>('analytics.pixels');

/** The rollup engine: sources, dirty hours, runs and reads. */
export const STATS = token<RollupEngine>('analytics.stats');

/** The stored snapshots. */
export const SNAPSHOTS = token<SnapshotStore>('analytics.snapshots');
