import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { TESTING_CONFIG, testingProvider } from '../../src/index.mts';

describe('testingProvider', () => {
  it('binds the testing section with local targets by default', async () => {
    const app = createApp({ providers: [testingProvider], config: {} });
    await app.boot();
    expect(app.get(TESTING_CONFIG).targets).toMatchObject({ default: 'local', full: 'local' });
  });

  it('keeps the devbox target settings', async () => {
    const app = createApp({
      providers: [testingProvider],
      config: {
        testing: {
          targets: {
            full: 'devbox-ssh',
            devbox: { version: '3.0.0', wantTokens: 12, minTokens: 4 },
            'devbox-ssh': { target: 'lan1' },
            'devbox-runpod': { cpus: 16, maxHourly: 1, idleSeconds: 7200 },
          },
          seed: 48213,
          workers: 6,
        },
      },
    });
    await app.boot();
    const cfg = app.get(TESTING_CONFIG);
    expect(cfg.targets.full).toBe('devbox-ssh');
    expect(cfg.targets['devbox-runpod']?.cpus).toBe(16);
    expect(cfg.seed).toBe(48213);
    expect(cfg.workers).toBe(6);
  });

  it('fails boot on a devbox-ssh key other than target', () => {
    expect(() => createApp({ providers: [testingProvider], config: { testing: { targets: { 'devbox-ssh': { host: 'devbox' } } } } })).toThrow(
      expect.objectContaining({ message: expect.stringContaining('host') }),
    );
  });

  it('fails boot with BootError that names a bad key', () => {
    expect(() =>
      createApp({ providers: [testingProvider], config: { testing: { targets: { 'devbox-runpod': { maxHourly: 9 } } } } }),
    ).toThrow(expect.objectContaining({ message: expect.stringContaining('maxHourly') }));
    let error: unknown;
    try {
      createApp({ providers: [testingProvider], config: { testing: { workers: -1 } } });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(BootError);
    expect((error as Error).message).toContain('workers');
  });
});
