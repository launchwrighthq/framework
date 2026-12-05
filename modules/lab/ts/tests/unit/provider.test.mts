import { BootError, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { LAB_CONFIG, labProvider } from '../../src/index.mts';

let app: ReturnType<typeof createApp> | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

describe('labProvider', () => {
  it('binds the parsed lab section with its defaults', async () => {
    app = createApp({ providers: [labProvider], config: { lab: { maxFileBytes: 1000 } } });
    await app.boot();
    expect(app.get(LAB_CONFIG)).toMatchObject({ maxFileBytes: 1000, client: 'apps/client/vite.config.ts', devices: {} });
  });

  it('fails boot on a bad key and names it', async () => {
    const err = await Promise.resolve()
      .then(async () => {
        app = createApp({ providers: [labProvider], config: { lab: { maxFileBytes: -1 } } });
        await app.boot();
      })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(BootError);
    expect(String((err as BootError).message)).toContain('lab.maxFileBytes');
  });
});
