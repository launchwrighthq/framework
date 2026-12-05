import { provider } from '@launchwrighthq/kernel';

/**
 * The TS provider of `gpu`. It binds nothing: the fleet, broker and agent run on the Python side.
 * The TS side gives the Drizzle tables (`@launchwrighthq/gpu/schema`) for `lw db schema`.
 */
export const gpuProvider = provider({
  name: 'gpu',
  requires: ['kernel'],
  register() {
    return undefined;
  },
});
