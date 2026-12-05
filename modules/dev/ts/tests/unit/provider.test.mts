import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DEV_CONFIG, devProvider } from '../../src/index.mts';
import { rejection } from '../support/process.mts';

/** A config value: nothing binds it. */
const API_PORT = 8080;

describe('devProvider', () => {
  it('binds the parsed section as DEV_CONFIG', async () => {
    const app = createApp({ providers: [devProvider], config: { dev: { surfaces: { api: { cmd: 'node api.mjs', port: API_PORT } } } } });
    await app.boot();
    expect(app.get(DEV_CONFIG).surfaces.api?.port).toBe(API_PORT);
  });

  it('fails boot with BootError that names the missing key dev.surfaces.api.cmd', async () => {
    const err = await rejection(Promise.resolve().then(() => createApp({ providers: [devProvider], config: { dev: { surfaces: { api: { port: API_PORT } } } } }).boot()));
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"dev.surfaces.api.cmd"');
  });
});
