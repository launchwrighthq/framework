// The analytics tables. Physical names come from the table map.
import { analyticsEvents, analyticsRollups } from './events.mts';
import { analyticsDirtyHours, analyticsRollupState, analyticsSnapshots, analyticsStatBuckets } from './stats.mts';

export { analyticsEvents, analyticsRollups } from './events.mts';
export { analyticsDirtyHours, analyticsRollupState, analyticsSnapshots, analyticsStatBuckets } from './stats.mts';

/** Every table of the module, for `createTables` and the schema merge. */
export const analyticsTables = [analyticsEvents, analyticsRollups, analyticsStatBuckets, analyticsDirtyHours, analyticsRollupState, analyticsSnapshots];
