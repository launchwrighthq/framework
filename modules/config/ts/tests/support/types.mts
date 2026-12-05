// The registry of the `lw config types` test: the shared keys, the flags, and a module name with "-".
import { z } from '@launchwrighthq/kernel';
import { defineConfigRegistry, mergeConfigRegistries } from '../../src/index.mts';
import { flagRegistry } from './flags.mts';
import { registry } from './registry.mts';

const edge = defineConfigRegistry(
  z.object({ 'edge-cache': z.object({ ttl_ms: z.number().int().min(0).describe('The cache lifetime */ in ms') }) }),
  { 'edge-cache': { ttl_ms: 1000 } },
);

export const typesRegistry = mergeConfigRegistries(registry, flagRegistry, edge);

/** The import of the generated fixture file: the package source, as the tests folder sees it. */
export const TYPES_IMPORT = '../../../ts/src/index.mts';
