import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIRECTIVES, HARNESS_CONFIG, harnessProvider } from '../../src/index.mts';

describe('harnessProvider', () => {
  it('binds the config section with its defaults', async () => {
    const app = createApp({ providers: [harnessProvider], config: {} });
    await app.boot();
    const config = app.get(HARNESS_CONFIG);
    expect(config.gateCommand).toBe('lw verify');
    expect(config.guardedFiles).toEqual(['.env.production', '*.secret']);
    expect(config.directives).toEqual(DEFAULT_DIRECTIVES);
    expect(config.envDrift.stores).toEqual([{ name: 'secrets', push: 'lw env push --env {env}' }]);
  });

  it.each([
    [{ gateCommand: '' }, 'harness.gateCommand'],
    [{ envDrift: { stores: [{ name: 'a b', push: 'x' }] } }, 'harness.envDrift.stores.0.name'],
    [{ directives: { u: 'x' } }, 'harness.directives.u'],
  ])('a bad key fails boot with a BootError that names it (%#)', async (section, key) => {
    let error: unknown;
    try {
      const app = createApp({ providers: [harnessProvider], config: { harness: section } });
      await app.boot();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BootError);
    expect((error as BootError).message).toContain(key);
  });
});
