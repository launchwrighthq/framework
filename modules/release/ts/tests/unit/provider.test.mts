import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { RELEASE_CONFIG, releaseProvider } from '../../src/index.mts';

describe('releaseProvider', () => {
  it('binds the config section with its defaults', async () => {
    const app = createApp({ providers: [releaseProvider], config: {} });
    await app.boot();
    expect(app.get(RELEASE_CONFIG)).toEqual({ base: 'main', verify: 'lw verify' });
  });

  it('fails boot with a BootError that names an unknown key', async () => {
    let error: unknown;
    try {
      await createApp({ providers: [releaseProvider], config: { release: { release: '1.0.0' } } }).boot();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BootError);
    expect((error as BootError).message).toContain('release');
  });
});
