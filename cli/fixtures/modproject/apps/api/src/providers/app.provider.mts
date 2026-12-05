import { CONFIG_REGISTRY, defineConfigRegistry } from '@launchwrighthq/config';
import { provider, z } from '@launchwrighthq/kernel';

/** Binds the project config registry, so `lw config export` has keys to write. */
export default provider({
  name: 'app',
  requires: ['config'],
  register(app) {
    app.instance(
      CONFIG_REGISTRY,
      defineConfigRegistry(z.object({ app: z.object({ banner: z.string().default('hello').describe('The banner text') }) })),
    );
  },
});
