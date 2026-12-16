import { BootError, CONFIG, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { buildProvider } from '../../src/index.mts';
import { rejection } from '../support/build.mts';

describe('buildProvider', () => {
  it('boots with no build section and binds nothing', async () => {
    const app = createApp({ providers: [buildProvider], config: {} });
    await app.boot();
    expect(app.get(CONFIG).section('build')).toEqual({ budget: { payloadKb: 64, scriptKbBrotli: 375, maxPreloads: 5, maxStylesheets: 2 }, examples: {} });
    expect(app.bindings().filter((b) => b.boundBy === 'build')).toEqual([]);
  });

  it('fails boot with BootError that names the build section for an unknown key', async () => {
    const err = await rejection(Promise.resolve().then(() => createApp({ providers: [buildProvider], config: { build: { budget: 1 } } }).boot()));
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"build"');
    expect(err.message).toContain('budget');
  });
});
