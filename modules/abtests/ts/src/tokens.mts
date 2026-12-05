import { token } from '@launchwrighthq/kernel';
import type { AbtestService } from './services/abtests.mts';
import type { AbtestCatalog } from './services/catalog.mts';

/** The A/B test service: launch answer, events, results, split writes. */
export const ABTESTS = token<AbtestService>('abtests');

/**
 * The tests of the app. A project binds its catalog: `app.instance(ABTEST_CATALOG, defineAbtests(...))`,
 * and merges `catalog.registry` into `CONFIG_REGISTRY`. The provider binds an empty one when none is bound.
 */
export const ABTEST_CATALOG = token<AbtestCatalog>('abtests.catalog');
