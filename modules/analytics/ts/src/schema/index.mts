// The analytics tables. Physical names come from the table map.
import { analyticsEvents } from './events.mts';

export { analyticsEvents } from './events.mts';

/** Every table of the module, for `createTables` and the schema merge. */
export const analyticsTables = [analyticsEvents];
